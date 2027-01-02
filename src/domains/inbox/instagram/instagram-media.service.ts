import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { defaultId } from 'src/infrastructure/drizzle/id';
import type { ChatAttachment } from '../attachments';
import { ConversationsService } from '../conversations.service';

/** A little over the most Instagram lets people send. */
const MAX_BYTES = 30 * 1024 * 1024;

/** The files we keep. Nothing a browser would run as a page. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'application/pdf': 'pdf',
};

const MEDIA_HOSTS = ['fbcdn.net', 'cdninstagram.com', 'fbsbx.com'];

const onHost = (host: string, domains: string[]) =>
  domains.some((d) => host === d || host.endsWith(`.${d}`));

function httpsHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Whether a link is a file on Meta's own servers. Someone can share any
 * link in a DM, so nothing else is ever fetched from our server.
 */
export function isMetaMedia(url: string): boolean {
  const host = httpsHost(url);
  return !!host && onHost(host, MEDIA_HOSTS);
}

/** A page on instagram.com, like a shared post: kept as a link. */
export function isInstagramPage(url: string): boolean {
  const host = httpsHost(url);
  return !!host && onHost(host, ['instagram.com']);
}

/** Not worth trying again. */
class NotKept extends Error {}

/**
 * Customers' photos, voice notes and the rest. Meta's links expire, so each
 * file is copied to our own storage as it arrives, at an address nobody
 * can guess, under the company's folder (a company wipe deletes it).
 */
@Injectable()
export class InstagramMediaService {
  private readonly logger = new Logger(InstagramMediaService.name);

  constructor(
    private readonly aws: AwsService,
    private readonly conversations: ConversationsService,
  ) {}

  /** Copies a message's files. Throws to be tried again. */
  async copyFor(messageId: string, lastTry: boolean) {
    const message = await this.conversations.getMessage(messageId);
    if (!message?.attachments?.some(waiting)) return;
    const folder = `companies/${message.companyId}/chats/${message.conversationId}`;

    let again: Error | null = null;
    const done: ChatAttachment[] = [];
    const keys: string[] = [];
    for (const a of message.attachments) {
      if (!waiting(a)) {
        done.push(a);
        continue;
      }
      const source = a.sourceUrl!;
      if (!isMetaMedia(source)) {
        done.push({
          kind: a.kind,
          ...(isInstagramPage(source) ? { url: source } : { failed: true }),
        });
        continue;
      }
      try {
        const copy = await this.copy(source, folder);
        keys.push(copy.key);
        done.push({ kind: a.kind, ...copy });
      } catch (err) {
        const final = lastTry || err instanceof NotKept;
        this.logger.warn(
          `Couldn't copy a file for message ${messageId}${final ? '' : ', trying again'}: ${(err as Error).message}`,
        );
        if (!final) again = err as Error;
        done.push(final ? { kind: a.kind, failed: true } : a);
      }
    }
    const kept = await this.conversations.setAttachments(messageId, done);
    // They took the message back while it was being copied.
    if (!kept) await this.remove(keys);
    else if (again) throw again;
  }

  /** Our copy of a file on Meta's servers. */
  async copy(
    source: string,
    folder: string,
  ): Promise<{ url: string; key: string; contentType: string }> {
    if (!isMetaMedia(source)) throw new NotKept('Not a file on Meta');
    const res = await axios
      .get<ArrayBuffer>(source, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        maxContentLength: MAX_BYTES,
        maxRedirects: 3,
        beforeRedirect: (options: { href?: string }) => {
          if (!options.href || !isMetaMedia(options.href)) {
            throw new NotKept('Sent on to another site');
          }
        },
      })
      .catch((err: unknown) => {
        const status = axios.isAxiosError(err)
          ? err.response?.status
          : undefined;
        // Gone or refused: the link has expired. The link itself stays out
        // of the log, since it opens the customer's file.
        if (status && status >= 400 && status < 500 && status !== 429) {
          throw new NotKept(`HTTP ${status}`);
        }
        throw new Error(status ? `HTTP ${status}` : 'No answer');
      });
    const contentType = String(res.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const extension = EXTENSIONS[contentType];
    if (!extension) throw new NotKept(`A ${contentType || 'nameless'} file`);
    const { key, url } = await this.aws.uploadPublicObject({
      key: `${folder}/${defaultId()}.${extension}`,
      body: Buffer.from(res.data),
      contentType,
    });
    return { key, url, contentType };
  }

  /** Deletes our copies. Never in the way: what's left is only a file. */
  async remove(keys: string[]) {
    if (!keys.length) return;
    await this.aws.deleteKeys(keys).catch((err: Error) => {
      this.logger.warn(`Couldn't delete ${keys.length} files: ${err.message}`);
    });
  }
}

const waiting = (a: ChatAttachment) => !!a.sourceUrl && !a.url && !a.failed;
