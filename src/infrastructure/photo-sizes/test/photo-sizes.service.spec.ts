import * as sharp from 'sharp';
import { PhotoSizesService } from '../photo-sizes.service';
import {
  PHOTO_WIDTHS,
  isPhotoKey,
  photoKeyOf,
  photoSizeKey,
  photoSizeKeys,
} from '../photo-sizes';

const KEY = 'companies/1/products/a b.webp';

function setup(file: Buffer | null, type = 'image/webp') {
  const saved = new Map<string, { body: Buffer; cacheControl?: string }>();
  const queue = { addBulk: jest.fn().mockResolvedValue([]) };
  const aws = {
    publicUrlForKey: (key: string) => `https://cdn.test/${key}`,
    uploadPublicObject: jest.fn(async (o: any) => void saved.set(o.key, o)),
  };
  const fetched = jest.spyOn(global, 'fetch').mockImplementation(async () =>
    file
      ? new Response(new Uint8Array(file), {
          headers: { 'content-type': type },
        })
      : new Response(null, { status: 403 }),
  );
  const service = new PhotoSizesService(queue as any, aws as any);
  return { service, queue, saved, fetched };
}

const photo = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 3, background: '#7a5c3e' },
  });

afterEach(() => jest.restoreAllMocks());

describe('photo size names', () => {
  it('sit beside the original', () => {
    expect(photoSizeKey(KEY, 1200)).toBe(`${KEY}.sizes/1200.webp`);
    expect(photoSizeKeys(KEY)).toHaveLength(PHOTO_WIDTHS.length + 1);
  });

  it('are only for photos, and never for a copy', () => {
    expect(isPhotoKey('a/invoice.pdf')).toBe(false);
    expect(isPhotoKey('a/clip.mp4')).toBe(false);
    expect(isPhotoKey('a/logo.svg')).toBe(false);
    expect(isPhotoKey(photoSizeKey(KEY, 640))).toBe(false);
    expect(photoSizeKeys('a/invoice.pdf')).toEqual([]);
  });

  it('come from an address or a key', () => {
    expect(photoKeyOf('https://cdn.test/companies/1/products/a%20b.webp')).toBe(
      KEY,
    );
    expect(photoKeyOf(KEY)).toBe(KEY);
    expect(photoKeyOf('https://')).toBeNull();
    expect(photoKeyOf(null)).toBeNull();
  });
});

describe('making the sizes', () => {
  it('saves every width and the blur, none wider than the photo', async () => {
    const { service, saved } = setup(await photo(1000, 1250).webp().toBuffer());
    expect(await service.make(KEY)).toBe(true);
    expect([...saved.keys()].sort()).toEqual(photoSizeKeys(KEY).sort());

    const widthOf = async (size: number | 'blur') =>
      (await sharp(saved.get(photoSizeKey(KEY, size))!.body).metadata()).width;
    expect(await widthOf('blur')).toBe(16);
    expect(await widthOf(640)).toBe(640);
    expect(await widthOf(828)).toBe(828);
    expect(await widthOf(1200)).toBe(1000);
    expect(await widthOf(2560)).toBe(1000);
    expect(saved.get(photoSizeKey(KEY, 'blur'))!.body.length).toBeLessThan(600);
    for (const { cacheControl } of saved.values())
      expect(cacheControl).toContain('immutable');
  });

  it('turns a photo the way the camera held it', async () => {
    const { service, saved } = setup(
      await photo(400, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer(),
      'image/jpeg',
    );
    await service.make('p/a.jpg');
    const meta = await sharp(
      saved.get(photoSizeKey('p/a.jpg', 128))!.body,
    ).metadata();
    expect(meta.height).toBe(256);
  });

  it('keeps a see-through background', async () => {
    const { service, saved } = setup(
      await sharp({
        create: {
          width: 300,
          height: 300,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .png()
        .toBuffer(),
      'image/png',
    );
    await service.make('p/logo.png');
    const meta = await sharp(
      saved.get(photoSizeKey('p/logo.png', 128))!.body,
    ).metadata();
    expect(meta.hasAlpha).toBe(true);
  });

  it('makes nothing for a photo the public cannot open', async () => {
    const { service, saved, fetched } = setup(null);
    expect(await service.make(KEY)).toBe(false);
    expect(saved.size).toBe(0);
    expect(fetched.mock.calls[0][0]).toBe(
      'https://cdn.test/companies/1/products/a%20b.webp',
    );
  });

  it('makes nothing for a file that is not a photo inside', async () => {
    const { service, saved } = setup(Buffer.from('not a photo'));
    expect(await service.make(KEY)).toBe(false);
    const page = setup(Buffer.from('<html></html>'), 'text/html');
    expect(await page.service.make(KEY)).toBe(false);
    expect(saved.size + page.saved.size).toBe(0);
  });
});

describe('asking for them', () => {
  it('queues each photo once, and nothing that is not one', async () => {
    const { service, queue } = setup(null);
    const n = await service.enqueue([
      KEY,
      'https://cdn.test/companies/1/products/a%20b.webp',
      'p/invoice.pdf',
      null,
    ]);
    expect(n).toBe(1);
    const jobs = queue.addBulk.mock.calls[0][0];
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data).toEqual({ key: KEY });
    expect(jobs[0].opts.jobId).toMatch(/^[0-9a-f]{40}$/);
  });

  it('never fails an upload when the queue is down', async () => {
    const { service, queue } = setup(null);
    queue.addBulk.mockRejectedValue(new Error('no redis'));
    expect(() => service.prepare(KEY)).not.toThrow();
    await new Promise((r) => setImmediate(r));
  });
});
