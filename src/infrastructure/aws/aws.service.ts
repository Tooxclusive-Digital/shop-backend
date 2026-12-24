import { Injectable, Inject } from '@nestjs/common';
import {
  PutObjectCommand,
  S3Client,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  HeadObjectCommand,
  CopyObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ConfigService } from '@nestjs/config';
import { db } from '../drizzle/types/drizzle';
import { DRIZZLE } from '../drizzle/drizzle.module';
import { Readable } from 'stream';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { photoSizeKeys } from '../photo-sizes/photo-sizes';

function guessMimeType(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') return 'text/csv';
  if (ext === '.xlsx')
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'application/octet-stream';
}

/**
 * A key with a version folder before the file name:
 * "company-1/invoices/i1/invoice__INV-1.pdf" becomes
 * "company-1/invoices/i1/<version>/invoice__INV-1.pdf". The file name
 * people download stays the same; the address is new each time.
 */
export function versionedKey(
  key: string,
  version: string = Date.now().toString(36),
): string {
  const slash = key.lastIndexOf('/');
  return slash < 0
    ? `${version}/${key}`
    : `${key.slice(0, slash)}/${version}/${key.slice(slash + 1)}`;
}

@Injectable()
export class AwsService {
  private s3Client = new S3Client({
    region: this.configService.get<string>('AWS_REGION'),
  });

  constructor(
    private configService: ConfigService,
    @Inject(DRIZZLE) private db: db,
  ) {}

  private region() {
    const r = this.configService.get<string>('AWS_REGION');
    if (!r) throw new Error('AWS_REGION not configured');
    return r;
  }

  private bucket() {
    const b = this.configService.get<string>('AWS_BUCKET_NAME');
    if (!b) throw new Error('AWS_BUCKET_NAME not configured');
    return b;
  }

  /**
   * The address a file is saved and served under: the CDN in front of the
   * bucket (CDN_BASE_URL, https://cdn.salescenta.com), or the bucket itself
   * where none is set, as in local development. Saved as is, so each file
   * has one address in the database and nothing rewrites it on the way
   * out. Code that needs the key back reads it from the path, which is the
   * same under either host.
   */
  public publicUrlForKey(key: string) {
    const cdn = this.configService
      .get<string>('CDN_BASE_URL')
      ?.trim()
      .replace(/\/+$/, '');
    if (cdn) return `${cdn}/${key}`;
    return `https://${this.bucket()}.s3.${this.region()}.amazonaws.com/${key}`;
  }

  /**
   * ✅ If your bucket has Object Ownership = "Bucket owner enforced"
   * ACLs are disabled and MUST NOT be used.
   *
   * Set AWS_S3_PUBLIC_READ=true only if you actually want public objects and your bucket policy allows it.
   * Otherwise keep false and serve via signed URLs / CloudFront later.
   */
  private publicReadEnabled() {
    return true;
  }

  async headObject(key: string) {
    const res = await this.s3Client.send(
      new HeadObjectCommand({
        Bucket: this.bucket(),
        Key: key,
      }),
    );

    return {
      contentType: res.ContentType ?? null,
      contentLength:
        typeof res.ContentLength === 'number' ? res.ContentLength : null,
    };
  }

  /**
   * ✅ Existing base64 upload (kept)
   * - Removes ACL when public-read is not enabled
   */
  async uploadImageToS3(email: string, fileName: string, image: any) {
    const base64Data = Buffer.from(
      image.replace(/^data:image\/\w+;base64,/, ''),
      'base64',
    );

    const contentType = image.startsWith('data:image/png')
      ? 'image/png'
      : 'image/jpeg';

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucket(),
        Key: `${email}/${fileName}`,
        Body: base64Data,
        ContentEncoding: 'base64',
        ContentType: contentType,
        ...(this.publicReadEnabled() ? { ACL: 'public-read' } : {}),
      }),
    );

    return this.publicUrlForKey(`${email}/${fileName}`);
  }

  /**
   * ✅ Public object upload helper (kept)
   * - Removes ACL when public-read is not enabled
   */
  async uploadPublicObject(params: {
    key: string;
    body: Buffer;
    contentType: string;
    cacheControl?: string;
  }) {
    const { key, body, contentType, cacheControl } = params;

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucket(),
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(cacheControl ? { CacheControl: cacheControl } : {}),
        ...(this.publicReadEnabled() ? { ACL: 'public-read' } : {}),
      }),
    );

    const url = this.publicUrlForKey(key);
    return { key, url };
  }

  /**
   * Saves a generated PDF at a new address every time (versionedKey).
   * PDFs are regenerated in place (a reissued invoice keeps its id and
   * number, a quote is edited and downloaded again), and the CDN in front
   * of the bucket (cdn.salescenta.com) serves the copy it already has for
   * an address it has seen. With one fixed key per document, downloading
   * after a reissue gave the old PDF. Use the returned key and url, not
   * the key passed in.
   */
  async uploadPublicPdf(params: { key: string; pdfBuffer: Buffer }) {
    return this.uploadPublicObject({
      key: versionedKey(params.key),
      body: params.pdfBuffer,
      contentType: 'application/pdf',
      ...(this.publicReadEnabled() ? { ACL: 'public-read' } : {}),
    });
  }

  async getSignedUrl(key: string, expiresInSeconds = 300): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket(),
      Key: key,
    });

    return getSignedUrl(this.s3Client, command, {
      expiresIn: expiresInSeconds,
    });
  }

  async uploadBase64ImagePublic(params: {
    key: string;
    base64DataUrl: string;
  }) {
    const { key, base64DataUrl } = params;

    const base64 = base64DataUrl.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');

    const contentType = base64DataUrl.startsWith('data:image/png')
      ? 'image/png'
      : base64DataUrl.startsWith('data:image/webp')
        ? 'image/webp'
        : base64DataUrl.startsWith('data:image/svg+xml')
          ? 'image/svg+xml'
          : 'image/jpeg';

    return this.uploadPublicObject({ key, body: buffer, contentType });
  }

  /** Deletes a file and, for a photo, its ready-made sizes. */
  async deleteFromS3(storageKey: string) {
    await this.s3Client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket(),
        Key: storageKey,
      }),
    );
    // Left behind, they are only unused files: never fail a delete on it.
    await this.deleteObjects(photoSizeKeys(storageKey)).catch(() => undefined);

    return { ok: true };
  }

  /**
   * Deletes every object whose key starts with `prefix`, 1,000 at a time
   * (S3's batch limit). Returns how many were deleted. The prefix must end
   * in "/" so "companies/abc" can't also catch "companies/abcd…".
   */
  async deletePrefix(prefix: string): Promise<number> {
    if (!prefix.endsWith('/') || prefix.length < 3) {
      throw new Error(`Refusing to delete an unscoped S3 prefix: "${prefix}"`);
    }
    let deleted = 0;
    let token: string | undefined;
    do {
      const page = await this.s3Client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket(),
          Prefix: prefix,
          ContinuationToken: token,
          MaxKeys: 1000,
        }),
      );
      const keys = (page.Contents ?? [])
        .map((o) => o.Key)
        .filter((k): k is string => !!k);
      if (keys.length) {
        await this.s3Client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket(),
            Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        deleted += keys.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  }

  /**
   * Deletes exact keys, and the ready-made sizes of any that are photos.
   * Returns how many files were sent, not counting the sizes.
   */
  async deleteKeys(keys: string[]): Promise<number> {
    const unique = [...new Set(keys.filter(Boolean))];
    await this.deleteObjects(unique);
    await this.deleteObjects(unique.flatMap(photoSizeKeys));
    return unique.length;
  }

  /** Up to 1000 a request, S3's limit. */
  private async deleteObjects(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      await this.s3Client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket(),
          Delete: {
            Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
    }
  }

  extractKeyFromUrl(url: string) {
    try {
      const u = new URL(url);
      return u.pathname.replace(/^\//, '');
    } catch {
      return null;
    }
  }

  /**
   * ✅ NEW: presign PUT for client uploads
   * IMPORTANT:
   * - Do NOT set ACL in the presign if bucket ownership enforces ACLs disabled (common).
   * - Browser will PUT using the returned uploadUrl.
   */
  async createPresignedPutUrl(params: {
    key: string;
    contentType: string;
    expiresInSeconds?: number;
    publicRead?: boolean; // if omitted => uses env AWS_S3_PUBLIC_READ
  }) {
    const {
      key,
      contentType,
      expiresInSeconds = 300,
      publicRead = this.publicReadEnabled(),
    } = params;

    const command = new PutObjectCommand({
      Bucket: this.bucket(),
      Key: key,
      ContentType: contentType,
      ...(publicRead ? { ACL: 'public-read' } : {}),
    });

    const uploadUrl = await getSignedUrl(this.s3Client, command, {
      expiresIn: expiresInSeconds,
    });

    return {
      key,
      uploadUrl,
      url: this.publicUrlForKey(key),
    };
  }

  /**
   * ✅ ensure object exists before inserting DB
   */
  async assertObjectExists(key: string) {
    await this.s3Client.send(
      new HeadObjectCommand({
        Bucket: this.bucket(),
        Key: key,
      }),
    );
    return true;
  }

  /**
   * ✅ move object from tmp -> final (copy+delete)
   * - Do NOT set ACL if ACLs are disabled.
   */
  /** Copy object to a new key, keeping the original (used to duplicate a
   *  library file into a product's own key so each owns its image). */
  async copyObject(params: { fromKey: string; toKey: string }) {
    const { fromKey, toKey } = params;
    await this.s3Client.send(
      new CopyObjectCommand({
        Bucket: this.bucket(),
        CopySource: `${this.bucket()}/${encodeURIComponent(fromKey).replace(/%2F/g, '/')}`,
        Key: toKey,
        ...(this.publicReadEnabled() ? { ACL: 'public-read' } : {}),
      }),
    );
    return {
      key: toKey,
      url: this.publicUrlForKey(toKey),
    };
  }

  async moveObject(params: { fromKey: string; toKey: string }) {
    const { fromKey, toKey } = params;

    await this.s3Client.send(
      new CopyObjectCommand({
        Bucket: this.bucket(),
        CopySource: `${this.bucket()}/${fromKey}`,
        Key: toKey,
        ...(this.publicReadEnabled() ? { ACL: 'public-read' } : {}),
      }),
    );

    await this.deleteFromS3(fromKey);

    return {
      key: toKey,
      url: this.publicUrlForKey(toKey),
    };
  }

  async getObjectBuffer(
    key: string,
  ): Promise<{ buffer: Buffer; contentType?: string | null }> {
    const res = await this.s3Client.send(
      new GetObjectCommand({
        Bucket: this.bucket(),
        Key: key,
      }),
    );

    if (!res.Body) {
      throw new Error('S3 object body is empty');
    }

    const stream = res.Body as Readable;
    const chunks: Buffer[] = [];

    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    return {
      buffer: Buffer.concat(chunks),
      contentType: res.ContentType ?? null,
    };
  }

  // Report Logic

  async uploadFilePath(
    filePath: string,
    companyId: string,
    root: string, // e.g. 'report'
    folder: string, // e.g. 'products'
  ) {
    const buffer = await promisify(fs.readFile)(filePath);

    const fileName = path.basename(filePath);
    const key = `${root}/${companyId}/${folder}/${fileName}`;

    const mimeType = guessMimeType(filePath);

    return this.uploadBuffer(buffer, key, mimeType);
  }

  async uploadBuffer(buffer: Buffer, key: string, mimeType: string) {
    const bucket = this.configService.get('AWS_BUCKET_NAME');

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ACL: 'public-read',
      }),
    );

    const url = this.publicUrlForKey(key);
    return { key, url };
  }
}
