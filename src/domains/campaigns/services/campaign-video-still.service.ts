import { BadRequestException, Injectable } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Inboxes don't play video, so a video block is a still that links to the
 * video. This draws a play button on the still, so it reads as a video,
 * and saves the result as a new image. The original is left as it was.
 */
@Injectable()
export class CampaignVideoStillService {
  constructor(private readonly aws: AwsService) {}

  async makeStill(
    companyId: string,
    storeId: string,
    imageUrl: string,
  ): Promise<{ url: string }> {
    const key = this.keyOf(imageUrl);
    // Only images this company uploaded: the key is read straight from
    // the bucket, never fetched from an address someone typed.
    if (!key || !key.startsWith(`companies/${companyId}/`)) {
      throw new BadRequestException('Upload the still to this store first.');
    }

    const { buffer } = await this.aws.getObjectBuffer(key).catch(() => {
      throw new BadRequestException('That image could not be found.');
    });

    const sharpMod = await import('sharp');
    const sharp: any = (sharpMod as any).default ?? sharpMod;

    const base = await sharp(buffer)
      .rotate()
      .resize({ width: 1200, withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toBuffer({ resolveWithObject: true })
      .catch(() => {
        throw new BadRequestException('That file is not an image.');
      });

    const { width, height } = base.info as { width: number; height: number };
    const size = Math.max(
      64,
      Math.min(180, Math.round(Math.min(width, height) * 0.22)),
    );
    const button = Buffer.from(playButtonSvg(size));

    const output: Buffer = await sharp(base.data)
      .composite([
        {
          input: button,
          left: Math.round((width - size) / 2),
          top: Math.round((height - size) / 2),
        },
      ])
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();

    const uploaded = await this.aws.uploadPublicObject({
      key: `companies/${companyId}/stores/${storeId}/campaigns/video-stills/${defaultId()}.jpg`,
      body: output,
      contentType: 'image/jpeg',
    });

    return { url: uploaded.url };
  }

  /** The bucket key in a CDN or bucket address: its path, as saved. */
  private keyOf(url: string): string | null {
    try {
      return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ''));
    } catch {
      return null;
    }
  }
}

/** A dark translucent circle with a white triangle, sized `size` square. */
function playButtonSvg(size: number): string {
  const r = size / 2;
  const t = (n: number) => (n * size).toFixed(1);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <circle cx="${r}" cy="${r}" r="${r - 1}" fill="#000000" fill-opacity="0.55" stroke="#ffffff" stroke-opacity="0.9" stroke-width="${Math.max(2, size / 40)}"/>
  <polygon points="${t(0.41)},${t(0.3)} ${t(0.41)},${t(0.7)} ${t(0.73)},${t(0.5)}" fill="#ffffff"/>
</svg>`;
}
