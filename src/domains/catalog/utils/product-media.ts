import { BadRequestException } from '@nestjs/common';
import { sql, type AnyColumn } from 'drizzle-orm';

/**
 * A product's gallery holds photos and, optionally, one short video. The
 * video lives in product_images like a photo (its mime_type tells them
 * apart), so anything that picks "the first image" for a card, a cart line
 * or a feed has to skip it, and it can never be the default image or a
 * variant's image.
 */

export const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm'] as const;

/** Big enough for a 60 second 1080p clip; the admin warns well before. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export const MAX_VIDEOS_PER_PRODUCT = 1;

/**
 * Photos a product may have (its one video doesn't count). Products with
 * variants need room for several photos per colour, picked from this
 * gallery by the variant and colour-gallery pickers.
 */
export const MAX_VARIABLE_PRODUCT_PHOTOS = 40;
export const MAX_SIMPLE_PRODUCT_PHOTOS = 9;

export function maxProductPhotos(productType?: string | null): number {
  return productType === 'variable'
    ? MAX_VARIABLE_PRODUCT_PHOTOS
    : MAX_SIMPLE_PRODUCT_PHOTOS;
}

export function isVideoMime(mimeType?: string | null): boolean {
  return (mimeType ?? '').trim().toLowerCase().startsWith('video/');
}

/** File extension for an upload's mime type, for keys built without one. */
export function mediaExtension(
  mimeType?: string | null,
  fallback = '.jpg',
): string {
  const mt = (mimeType ?? '').trim().toLowerCase();
  if (mt === 'video/mp4') return '.mp4';
  if (mt === 'video/webm') return '.webm';
  if (mt.startsWith('image/')) return `.${mt.split('/')[1] || 'jpg'}`;
  return fallback;
}

/** SQL condition: the row is a photo (rows saved before videos have null). */
export function photosOnly(mimeTypeColumn: AnyColumn) {
  return sql`coalesce(${mimeTypeColumn}, '') not like 'video/%'`;
}

export function assertVideoMimeAllowed(mimeType?: string | null) {
  const mt = (mimeType ?? '').trim().toLowerCase();
  if (!(VIDEO_MIME_TYPES as readonly string[]).includes(mt)) {
    throw new BadRequestException('Videos must be MP4 or WebM');
  }
}

/**
 * Checks an uploaded video's size in storage (the presigned upload can't
 * cap it) and removes it when it's too big, so a rejected file doesn't
 * linger in the bucket. Returns the size, for the image row.
 */
export async function assertVideoObjectWithinLimit(
  aws: {
    headObject(key: string): Promise<{ contentLength: number | null }>;
    deleteFromS3(key: string): Promise<unknown>;
  },
  key: string,
) {
  const { contentLength } = await aws.headObject(key);
  if (contentLength != null && contentLength > MAX_VIDEO_BYTES) {
    try {
      await aws.deleteFromS3(key);
    } catch {
      // best effort
    }
    throw new BadRequestException(
      `Videos can be up to ${MAX_VIDEO_BYTES / 1024 / 1024} MB`,
    );
  }
  return contentLength;
}

/**
 * Positions for a submitted gallery: photos keep theirs, the video goes
 * after the last photo whatever position it was sent with. Throws when
 * more than one video is sent.
 */
export function galleryPositions(
  items: Array<{ isVideo: boolean; position?: number | null }>,
): number[] {
  const videos = items.filter((i) => i.isVideo).length;
  if (videos > MAX_VIDEOS_PER_PRODUCT) {
    throw new BadRequestException('A product can have one video');
  }

  const positions = items.map((item, i) =>
    typeof item.position === 'number' ? item.position : i,
  );
  const lastPhoto = Math.max(
    -1,
    ...positions.filter((_, i) => !items[i].isVideo),
  );
  return positions.map((p, i) => (items[i].isVideo ? lastPhoto + 1 : p));
}

/** The default image for a gallery: the chosen one, unless it's the video. */
export function pickDefaultPhoto<T extends { isVideo: boolean }>(
  items: T[],
  index: number,
): T | null {
  const chosen = items[index];
  if (chosen && !chosen.isVideo) return chosen;
  return items.find((i) => !i.isVideo) ?? null;
}
