import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ChatAttachment } from '../attachments';

/** One thing that happened in a DM, as Meta sends it. */
export type InstagramEvent = {
  sender?: { id?: string };
  recipient?: { id?: string };
  /** Epoch milliseconds, by Meta's clock. */
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    /** Sent by the account itself, from any app, ours included. */
    is_echo?: boolean;
    /** The account writing to itself. */
    is_self?: boolean;
    is_deleted?: boolean;
    is_unsupported?: boolean;
    app_id?: string | number;
    attachments?: Array<{ type?: string; payload?: { url?: string } }>;
    reply_to?: { mid?: string; story?: { id?: string; url?: string } };
  };
};

/** What one webhook call holds for one account. */
export type InstagramBatch = { accountId: string; events: InstagramEvent[] };

/**
 * Whether the call is Meta's: its signature is the body signed with our
 * app secret. Over the raw bytes, never the parsed body.
 */
export function signedByMeta(
  rawBody: Buffer,
  signature: string | undefined,
  appSecret: string,
): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(signature ?? '')?.[1];
  if (!given || !appSecret) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return timingSafeEqual(Buffer.from(given, 'hex'), expected);
}

/**
 * The messages in a webhook call, by account. Meta's docs show them in two
 * shapes, `messaging` and `changes`, so both are read. Anything that isn't
 * a message (read receipts, reactions) is left out.
 */
export function batchesOf(payload: unknown): InstagramBatch[] {
  const body = payload as {
    object?: string;
    entry?: Array<{
      id?: string | number;
      messaging?: InstagramEvent[];
      changes?: Array<{ field?: string; value?: InstagramEvent }>;
    }>;
  } | null;
  if (body?.object !== 'instagram' || !Array.isArray(body.entry)) return [];
  return body.entry
    .map((entry) => ({
      accountId: String(entry?.id ?? ''),
      events: [
        ...(Array.isArray(entry?.messaging) ? entry.messaging : []),
        ...(Array.isArray(entry?.changes) ? entry.changes : [])
          .filter((c) => c?.field === 'messages')
          .map((c) => c.value as InstagramEvent),
      ].filter((e) => !!e?.message),
    }))
    .filter((b) => b.accountId && b.events.length);
}

const KINDS: Record<string, ChatAttachment['kind']> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
  share: 'share',
  ig_post: 'share',
  ig_reel: 'share',
  reel: 'share',
  story: 'share',
  ig_story: 'share',
  story_mention: 'story_mention',
  ephemeral: 'view_once',
};

/** What a message says and what came with it, in our own terms. */
export function readMessage(m: NonNullable<InstagramEvent['message']>): {
  text: string;
  attachments: ChatAttachment[];
} {
  const attachments: ChatAttachment[] = [];
  const story = m.reply_to?.story;
  if (story) {
    attachments.push({ kind: 'story_reply', sourceUrl: story.url ?? null });
  }
  for (const a of m.attachments ?? []) {
    const kind = KINDS[a.type ?? ''] ?? 'unsupported';
    attachments.push({
      kind,
      ...(kind === 'view_once' || kind === 'unsupported'
        ? {}
        : { sourceUrl: a.payload?.url ?? null }),
    });
  }
  if (m.is_unsupported && !attachments.length) {
    attachments.push({ kind: 'unsupported' });
  }
  return { text: (m.text ?? '').trim(), attachments };
}
