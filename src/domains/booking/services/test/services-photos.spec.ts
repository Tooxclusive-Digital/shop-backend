import { BadRequestException } from '@nestjs/common';
import { MAX_SERVICE_PHOTOS, ServicesService } from '../services.service';
import { withStoreNameSeo } from 'src/domains/storefront-config/services/storefront-config.service';

/**
 * A service's photos: the cover stays services.image_id, the rest live in
 * service_images by position. What's tested is the order, the checks and
 * what an update writes, not Drizzle's SQL.
 */
describe('Service photos', () => {
  const selectReturning = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['from', 'innerJoin', 'where', 'orderBy']) {
      chain[m] = () => chain;
    }
    chain.execute = async () => rows;
    return chain;
  };

  const make = (db: Record<string, unknown>) => {
    const svc = Object.create(ServicesService.prototype) as ServicesService;
    Object.assign(svc, {
      db,
      cache: { bumpCompanyVersion: jest.fn() },
      audit: { logAction: jest.fn() },
    });
    return svc as any;
  };

  describe('photosFor', () => {
    it('puts the cover first, then the rest in order, without repeats', async () => {
      const svc = make({
        select: () =>
          selectReturning([
            { serviceId: 's1', id: 'm2', url: '/2.jpg', alt: 'Side' },
            { serviceId: 's1', id: 'm1', url: '/1.jpg', alt: null },
            { serviceId: 's1', id: 'm3', url: '/3.jpg', alt: null },
          ]),
      });

      const photos = await svc.photosFor([
        { id: 's1', imageId: 'm1', imageUrl: '/1.jpg' },
        { id: 's2', imageId: null, imageUrl: null },
      ]);

      expect(photos.get('s1')).toEqual([
        { id: 'm1', url: '/1.jpg', alt: null },
        { id: 'm2', url: '/2.jpg', alt: 'Side' },
        { id: 'm3', url: '/3.jpg', alt: null },
      ]);
      expect(photos.get('s2')).toEqual([]);
    });
  });

  describe('checkPhotos', () => {
    it('keeps the order given and drops repeats', async () => {
      const svc = make({
        select: () => selectReturning([{ id: 'a' }, { id: 'b' }]),
      });

      await expect(
        svc.checkPhotos('co', 'store', ['b', 'a', 'b']),
      ).resolves.toEqual(['b', 'a']);
    });

    it("refuses a photo that isn't this store's", async () => {
      const svc = make({ select: () => selectReturning([{ id: 'a' }]) });

      await expect(
        svc.checkPhotos('co', 'store', ['a', 'other-store']),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses more than the limit', async () => {
      const svc = make({ select: () => selectReturning([]) });
      const ids = Array.from(
        { length: MAX_SERVICE_PHOTOS + 1 },
        (_, i) => `m${i}`,
      );

      await expect(svc.checkPhotos('co', 'store', ids)).rejects.toThrow(
        `up to ${MAX_SERVICE_PHOTOS} photos`,
      );
    });
  });

  describe('update', () => {
    const existing = {
      id: 's1',
      storeId: 'store',
      categoryId: null,
      name: 'Silk press',
      slug: 'silk-press',
      description: null,
      featuresHtml: null,
      pricingType: 'flat',
      priceMinor: 2_500_000,
      priceSuffix: null,
      depositPercent: 30,
      durationMinutes: 120,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minLeadTimeHours: 24,
      maxAdvanceDays: 180,
      maxPartySize: 1,
      imageId: 'old-cover',
      sortOrder: 0,
      isActive: true,
      isBookableOnline: true,
    };

    const makeForUpdate = () => {
      const sets: any[] = [];
      const db = {
        update: () => ({
          set: (values: any) => {
            sets.push(values);
            const w: any = {};
            w.where = () => w;
            w.returning = () => w;
            w.execute = async () => [{ ...existing, ...values }];
            return w;
          },
        }),
      };
      const svc = make(db);
      svc.findByIdOrThrow = jest.fn().mockResolvedValue(existing);
      svc.checkPhotos = jest.fn(
        async (_c: string, _s: string, ids: string[]) => [...new Set(ids)],
      );
      svc.replaceExtraPhotos = jest.fn();
      svc.getStoreCurrency = jest.fn().mockResolvedValue('NGN');
      return { svc, sets };
    };

    it('makes the first photo the cover and the rest its other photos', async () => {
      const { svc, sets } = makeForUpdate();

      await svc.update('co', 's1', { imageIds: ['m2', 'm1', 'm3'] });

      expect(sets[0].imageId).toBe('m2');
      expect(svc.replaceExtraPhotos).toHaveBeenCalledWith('co', 's1', [
        'm1',
        'm3',
      ]);
    });

    it('clears every photo when given none', async () => {
      const { svc, sets } = makeForUpdate();

      await svc.update('co', 's1', { imageIds: [] });

      expect(sets[0].imageId).toBeNull();
      expect(svc.replaceExtraPhotos).toHaveBeenCalledWith('co', 's1', []);
    });

    it('leaves the other photos alone when only the cover is sent (the app)', async () => {
      const { svc, sets } = makeForUpdate();
      svc.assertImageBelongsToCompanyAndStore = jest.fn();

      await svc.update('co', 's1', { imageId: 'new-cover' });

      expect(sets[0].imageId).toBe('new-cover');
      expect(svc.replaceExtraPhotos).not.toHaveBeenCalled();
    });
  });
});

describe('withStoreNameSeo', () => {
  it("replaces the base config's placeholder with the store's name", () => {
    expect(
      withStoreNameSeo(
        { title: 'Storefront', siteName: 'Storefront', description: 'x' },
        'Ivory Lane Studio',
      ),
    ).toEqual({
      title: 'Ivory Lane Studio',
      siteName: 'Ivory Lane Studio',
      description: 'x',
    });
  });

  it("keeps a title the merchant set, and fills one that's missing", () => {
    expect(
      withStoreNameSeo({ title: 'Ivory Lane | Lekki salon' }, 'Ivory Lane'),
    ).toEqual({ title: 'Ivory Lane | Lekki salon', siteName: 'Ivory Lane' });
  });
});
