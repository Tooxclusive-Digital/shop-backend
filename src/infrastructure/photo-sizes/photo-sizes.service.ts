import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  BLUR_WIDTH,
  PHOTO_WIDTHS,
  isPhotoKey,
  photoKeyOf,
  photoSizeKey,
} from './photo-sizes';

export const PHOTO_SIZES_QUEUE = 'photoSizes';

const DAY = 24 * 60 * 60;
/** Far above any upload; stops one odd file filling the server's memory. */
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 100_000_000;

/** Makes a photo's ready-made copies. See photo-sizes.ts for why. */
@Injectable()
export class PhotoSizesService {
  private readonly logger = new Logger(PhotoSizesService.name);

  constructor(
    @InjectQueue(PHOTO_SIZES_QUEUE) private readonly queue: Queue,
    private readonly aws: AwsService,
  ) {}

  /**
   * Has the copies made in the background. Returns at once and never
   * throws: an upload must not wait or fail over this, and until the copies
   * are there the storefront resizes the photo itself, as it always did.
   */
  prepare(...photos: (string | null | undefined)[]): void {
    this.enqueue(photos).catch((err: Error) =>
      this.logger.warn(`Couldn't queue photo sizes: ${err.message}`),
    );
  }

  /**
   * The same, waiting until the photos are queued. Returns how many were.
   * Asking again for a photo within a day does nothing, so a file that
   * can't be resized isn't tried on every page view.
   *
   * `later` puts them behind everything asked for by an upload or a
   * shopper, for a large batch.
   */
  async enqueue(
    photos: (string | null | undefined)[],
    { later = false } = {},
  ): Promise<number> {
    const keys = [...new Set(photos.map(photoKeyOf).filter(isPhotoKey))];
    if (!keys.length) return 0;
    await this.queue.addBulk(
      keys.map((key) => ({
        name: 'make',
        data: { key },
        opts: {
          jobId: createHash('sha1').update(key).digest('hex'),
          attempts: 3,
          backoff: { type: 'exponential' as const, delay: 5_000 },
          removeOnComplete: { age: DAY },
          removeOnFail: { age: DAY },
          ...(later ? { priority: 10 } : {}),
        },
      })),
    );
    return keys.length;
  }

  /**
   * Makes and saves every copy of one photo. Returns false for a file that
   * has none: an animation, or something that isn't a photo after all.
   */
  async make(key: string): Promise<boolean> {
    if (!isPhotoKey(key)) return false;
    const original = await this.download(key);
    if (!original) return false;

    const sharpMod = await import('sharp');
    const sharp: any = (sharpMod as any).default ?? sharpMod;
    const read = (input: Buffer, options = {}) =>
      sharp(input, {
        limitInputPixels: MAX_PIXELS,
        failOn: 'none',
        sequentialRead: true,
        ...options,
      });

    const meta = await read(original)
      .metadata()
      .catch(() => null);
    if (!meta?.width || (meta.pages ?? 1) > 1) return false;

    // Opened once at the largest size; the others are cut down from that.
    const largest = PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
    const { data, info } = await read(original)
      .rotate()
      .resize({ width: largest, withoutEnlargement: true })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    const raw = {
      raw: { width: info.width, height: info.height, channels: info.channels },
    };
    const copy = (width: number, quality: number): Promise<Buffer> =>
      read(data, raw)
        .resize({ width, withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();

    await this.save(photoSizeKey(key, 'blur'), await copy(BLUR_WIDTH, 40));
    // A photo narrower than a size is saved as it is for that size too, so
    // every name the storefront can ask for is there.
    let whole: Buffer | null = null;
    for (const width of PHOTO_WIDTHS) {
      const body: Buffer = whole ?? (await copy(width, 75));
      if (width >= info.width) whole = body;
      await this.save(photoSizeKey(key, width), body);
    }
    return true;
  }

  private save(key: string, body: Buffer) {
    return this.aws.uploadPublicObject({
      key,
      body,
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }

  /**
   * Read from its public address, never with our own keys to the bucket:
   * the copies are public, so only a photo that already is may have them.
   */
  private async download(key: string): Promise<Buffer | null> {
    const address = this.aws.publicUrlForKey(
      key.split('/').map(encodeURIComponent).join('/'),
    );
    const res = await fetch(address, { signal: AbortSignal.timeout(30_000) });
    if (res.status === 403 || res.status === 404) return null;
    if (!res.ok) throw new Error(`${res.status} reading ${key}`);
    if (
      !/^(image\/|application\/octet-stream)/i.test(
        res.headers.get('content-type') ?? '',
      )
    )
      return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null;
    return Buffer.from(await res.arrayBuffer());
  }
}
