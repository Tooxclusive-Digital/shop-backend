import { BadRequestException } from '@nestjs/common';
import {
  MAX_VIDEO_BYTES,
  assertVideoMimeAllowed,
  assertVideoObjectWithinLimit,
  galleryPositions,
  isVideoMime,
  mediaExtension,
  pickDefaultPhoto,
} from '../product-media';
import { mapProductToDetailResponse } from '../../mappers/product.mapper';

describe('product media', () => {
  it('tells videos from photos, treating a missing type as a photo', () => {
    expect(isVideoMime('video/mp4')).toBe(true);
    expect(isVideoMime(' Video/WebM ')).toBe(true);
    expect(isVideoMime('image/jpeg')).toBe(false);
    expect(isVideoMime(null)).toBe(false);
  });

  it('accepts MP4 and WebM only', () => {
    expect(() => assertVideoMimeAllowed('video/mp4')).not.toThrow();
    expect(() => assertVideoMimeAllowed('video/webm')).not.toThrow();
    expect(() => assertVideoMimeAllowed('video/quicktime')).toThrow(
      BadRequestException,
    );
  });

  it('names files by type', () => {
    expect(mediaExtension('video/mp4')).toBe('.mp4');
    expect(mediaExtension('video/webm')).toBe('.webm');
    expect(mediaExtension('image/png')).toBe('.png');
    expect(mediaExtension('application/pdf', '.bin')).toBe('.bin');
  });

  describe('galleryPositions', () => {
    it('puts the video after the last photo, wherever it was sent', () => {
      expect(
        galleryPositions([
          { isVideo: true, position: 0 },
          { isVideo: false, position: 1 },
          { isVideo: false, position: 2 },
        ]),
      ).toEqual([3, 1, 2]);
    });

    it('falls back to array order for photos without a position', () => {
      expect(
        galleryPositions([
          { isVideo: false },
          { isVideo: false },
          { isVideo: true },
        ]),
      ).toEqual([0, 1, 2]);
    });

    it('allows a gallery that is only a video', () => {
      expect(galleryPositions([{ isVideo: true, position: 4 }])).toEqual([0]);
    });

    it('refuses a second video', () => {
      expect(() =>
        galleryPositions([{ isVideo: true }, { isVideo: true }]),
      ).toThrow('A product can have one video');
    });
  });

  describe('pickDefaultPhoto', () => {
    const items = [
      { id: 'a', isVideo: false },
      { id: 'b', isVideo: false },
      { id: 'v', isVideo: true },
    ];

    it('keeps the chosen photo', () => {
      expect(pickDefaultPhoto(items, 1)?.id).toBe('b');
    });

    it('never picks the video, falling back to the first photo', () => {
      expect(pickDefaultPhoto(items, 2)?.id).toBe('a');
      expect(pickDefaultPhoto(items, 9)?.id).toBe('a');
    });

    it('has no default when there is only a video', () => {
      expect(pickDefaultPhoto([{ id: 'v', isVideo: true }], 0)).toBeNull();
    });
  });

  describe('assertVideoObjectWithinLimit', () => {
    const aws = (contentLength: number | null) => ({
      headObject: jest.fn().mockResolvedValue({ contentLength }),
      deleteFromS3: jest.fn().mockResolvedValue(undefined),
    });

    it('passes a video within the limit, keeps it and gives its size', async () => {
      const s3 = aws(MAX_VIDEO_BYTES);
      await expect(assertVideoObjectWithinLimit(s3, 'k')).resolves.toBe(
        MAX_VIDEO_BYTES,
      );
      expect(s3.deleteFromS3).not.toHaveBeenCalled();
    });

    it('rejects a video over the limit and deletes the upload', async () => {
      const s3 = aws(MAX_VIDEO_BYTES + 1);
      await expect(assertVideoObjectWithinLimit(s3, 'k')).rejects.toThrow(
        'Videos can be up to 50 MB',
      );
      expect(s3.deleteFromS3).toHaveBeenCalledWith('k');
    });
  });
});

describe('mapProductToDetailResponse video', () => {
  const row = (
    id: string,
    position: number,
    mimeType: string | null,
    deletedAt: Date | null = null,
  ) =>
    ({
      id,
      url: `https://bucket.s3.amazonaws.com/${id}`,
      altText: id,
      position,
      mimeType,
      deletedAt,
    }) as any;

  const product = (images: any[], defaultImage: any = null) =>
    ({
      id: 'p',
      name: 'Lipstick',
      slug: 'lipstick',
      productType: 'simple',
      images,
      defaultImage,
      variants: [],
      options: [],
      productCategories: [],
    }) as any;

  it('keeps the video out of images and returns it on its own', () => {
    const photo = row('photo', 0, 'image/jpeg');
    const out = mapProductToDetailResponse(
      product([row('clip', 0, 'video/mp4'), photo, row('old', 1, null)], photo),
    );

    expect(out.images.map((i) => i.id)).toEqual(['photo', 'old']);
    expect(out.video).toMatchObject({ id: 'clip', mimeType: 'video/mp4' });
    expect(out.video?.src).toContain('clip');
  });

  it('has no video when there is none, or it was removed', () => {
    expect(
      mapProductToDetailResponse(product([row('a', 0, 'image/png')])).video,
    ).toBeNull();
    expect(
      mapProductToDetailResponse(
        product([
          row('a', 0, 'image/png'),
          row('v', 1, 'video/mp4', new Date()),
        ]),
      ).video,
    ).toBeNull();
  });

  it('never makes the video the hero', () => {
    const clip = row('clip', 0, 'video/mp4');
    const out = mapProductToDetailResponse(
      product([clip, row('a', 1, 'image/jpeg')], clip),
    );
    expect(out.images[0]?.id).toBe('a');
  });

  it('returns the dimensions diagram apart from the gallery', () => {
    const diagram =
      'https://bucket.s3.amazonaws.com/companies/c/products/p/dimensions/d.webp';
    const out = mapProductToDetailResponse({
      ...product([row('a', 0, 'image/png')]),
      dimensionsImageUrl: diagram,
    });

    expect(out.dimensions_image).toEqual({
      src: expect.stringContaining('dimensions/d.webp'),
      alt: 'Lipstick dimensions',
    });
    expect(out.images.map((i) => i.id)).toEqual(['a']);
  });

  it('has no dimensions diagram when the product has none', () => {
    expect(
      mapProductToDetailResponse(product([row('a', 0, 'image/png')]))
        .dimensions_image,
    ).toBeNull();
  });
});
