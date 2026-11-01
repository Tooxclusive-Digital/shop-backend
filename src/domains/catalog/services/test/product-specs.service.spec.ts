import { ProductSpecsService } from '../product-specs.service';
import { BadRequestException } from '@nestjs/common';

/**
 * Key derivation and the duplicate guard are the rules worth pinning:
 * both are pure, and both decide whether a save succeeds or fails with
 * something the merchant can act on.
 */
describe('ProductSpecsService', () => {
  const make = () =>
    new ProductSpecsService(
      null as any,
      { bumpCompanyVersion: jest.fn() } as any,
      { logAction: jest.fn() } as any,
      null as any,
    );

  describe('deriveKey', () => {
    const derive = (label: string) => (make() as any).deriveKey(label);

    it('lowercases and underscores a label', () => {
      expect(derive('Fill Power')).toBe('fill_power');
    });

    it('collapses punctuation and repeated separators', () => {
      expect(derive('Width / Depth  (cm)')).toBe('width_depth_cm');
    });

    it('trims leading and trailing separators', () => {
      expect(derive('  -- Firmness --  ')).toBe('firmness');
    });

    it('treats labels differing only in case as one key', () => {
      expect(derive('FIRMNESS')).toBe(derive('firmness'));
    });

    it('rejects a label with nothing to key on', () => {
      expect(() => derive('---')).toThrow(BadRequestException);
    });
  });

  describe('normalizeGroup', () => {
    const norm = (g?: string | null) => (make() as any).normalizeGroup(g);

    it('lowercases and underscores', () => {
      expect(norm('Size Guide')).toBe('size_guide');
    });

    it('maps empty and whitespace to null, not an empty group', () => {
      expect(norm('')).toBeNull();
      expect(norm('   ')).toBeNull();
      expect(norm(undefined)).toBeNull();
      expect(norm(null)).toBeNull();
    });
  });

  describe('replaceForProduct', () => {
    const svc = () => {
      const s = make();
      (s as any).assertProductBelongsToCompany = jest
        .fn()
        .mockResolvedValue({ id: 'p1' });
      return s;
    };

    it('rejects two specs that resolve to the same key', async () => {
      // "Firmness" and "firmness" both derive to `firmness`, which would
      // otherwise trip the unique index mid-insert and surface as a
      // Postgres error rather than a fixable message.
      await expect(
        svc().replaceForProduct('co1', 'p1', [
          { label: 'Firmness', value: '6' },
          { label: 'firmness', value: '7' },
        ]),
      ).rejects.toThrow(/same key/i);
    });

    it('rejects a spec with no value', async () => {
      await expect(
        svc().replaceForProduct('co1', 'p1', [{ label: 'Width', value: '  ' }]),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a spec with no label', async () => {
      await expect(
        svc().replaceForProduct('co1', 'p1', [{ label: '', value: '150' }]),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects more specs than the cap', async () => {
      const many = Array.from({ length: 201 }, (_, i) => ({
        label: `Spec ${i}`,
        value: 'x',
      }));

      await expect(svc().replaceForProduct('co1', 'p1', many)).rejects.toThrow(
        /at most 200/i,
      );
    });
  });

  /**
   * The diagram is attached from a storage key the client sends, so the
   * key checks are what stop one company attaching another's file, and
   * the file handling is what keeps a replaced diagram from lingering.
   */
  describe('dimensions diagram', () => {
    const UPLOAD_KEY = 'companies/co1/products/abc-diagram.webp';

    const setup = (existing: {
      dimensionsImageUrl: string | null;
      dimensionsImageStorageKey: string | null;
    }) => {
      const saved: Record<string, unknown>[] = [];
      const db = {
        update: jest.fn(() => ({
          set: (values: Record<string, unknown>) => {
            saved.push(values);
            return { where: () => ({ execute: jest.fn() }) };
          },
        })),
      };
      const cache = { bumpCompanyVersion: jest.fn() };
      const aws = {
        assertObjectExists: jest.fn().mockResolvedValue(true),
        moveObject: jest.fn(({ toKey }: { toKey: string }) =>
          Promise.resolve({ key: toKey, url: `https://cdn.test/${toKey}` }),
        ),
        deleteKeys: jest.fn().mockResolvedValue(1),
      };
      const s = new ProductSpecsService(
        db as any,
        cache as any,
        { logAction: jest.fn() } as any,
        aws as any,
      );
      (s as any).assertProductBelongsToCompany = jest
        .fn()
        .mockResolvedValue({ id: 'p1', ...existing });
      return { s, saved, aws, cache };
    };

    const none = { dimensionsImageUrl: null, dimensionsImageStorageKey: null };
    const old = {
      dimensionsImageUrl: 'https://cdn.test/old.webp',
      dimensionsImageStorageKey:
        'companies/co1/products/p1/dimensions/old.webp',
    };

    it.each([
      ['another company', 'companies/co2/products/abc-diagram.webp'],
      ['a file already in use', 'companies/co1/products/p9/dimensions/x.webp'],
      ['a product photo', 'companies/co1/products/p9/photo.webp'],
      ['a path that climbs out', 'companies/co1/products/../co2/x.webp'],
      ['the uploads folder itself', 'companies/co1/products/'],
    ])('refuses a key from %s', async (_why, key) => {
      const { s, aws } = setup(none);
      await expect(
        s.setDimensionsImage('co1', 'p1', { key, mimeType: 'image/webp' }),
      ).rejects.toThrow(BadRequestException);
      expect(aws.moveObject).not.toHaveBeenCalled();
    });

    it('refuses a file type it cannot show', async () => {
      const { s } = setup(none);
      await expect(
        s.setDimensionsImage('co1', 'p1', {
          key: UPLOAD_KEY,
          mimeType: 'image/svg+xml' as any,
        }),
      ).rejects.toThrow(/WebP, PNG or JPEG/);
    });

    it('says so when the upload is missing', async () => {
      const { s, aws } = setup(none);
      aws.assertObjectExists.mockRejectedValue(new Error('NotFound'));
      await expect(
        s.setDimensionsImage('co1', 'p1', {
          key: UPLOAD_KEY,
          mimeType: 'image/webp',
        }),
      ).rejects.toThrow(/could not be found/);
    });

    it('moves the upload under the product and saves it', async () => {
      const { s, saved, aws, cache } = setup(none);

      const out = await s.setDimensionsImage('co1', 'p1', {
        key: UPLOAD_KEY,
        mimeType: 'image/png',
      });

      const toKey = aws.moveObject.mock.calls[0][0].toKey as string;
      expect(toKey).toMatch(
        /^companies\/co1\/products\/p1\/dimensions\/[^/]+\.png$/,
      );
      expect(saved[0]).toMatchObject({
        dimensionsImageUrl: `https://cdn.test/${toKey}`,
        dimensionsImageStorageKey: toKey,
      });
      expect(out).toEqual({ url: `https://cdn.test/${toKey}` });
      expect(aws.deleteKeys).not.toHaveBeenCalled();
      expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('co1');
    });

    it('still takes an upload presigned into tmp/ before the change', async () => {
      const { s, aws } = setup(none);
      await s.setDimensionsImage('co1', 'p1', {
        key: 'companies/co1/products/tmp/abc-diagram.webp',
        mimeType: 'image/webp',
      });
      expect(aws.moveObject).toHaveBeenCalledWith(
        expect.objectContaining({
          fromKey: 'companies/co1/products/tmp/abc-diagram.webp',
        }),
      );
    });

    it('deletes the diagram it replaces', async () => {
      const { s, aws } = setup(old);
      await s.setDimensionsImage('co1', 'p1', {
        key: UPLOAD_KEY,
        mimeType: 'image/webp',
      });
      expect(aws.deleteKeys).toHaveBeenCalledWith([
        old.dimensionsImageStorageKey,
      ]);
    });

    it('keeps the new diagram when deleting the old file fails', async () => {
      const { s, saved, aws } = setup(old);
      aws.deleteKeys.mockRejectedValue(new Error('S3 down'));
      await expect(
        s.setDimensionsImage('co1', 'p1', {
          key: UPLOAD_KEY,
          mimeType: 'image/webp',
        }),
      ).resolves.toHaveProperty('url');
      expect(saved).toHaveLength(1);
    });

    it('removes the diagram and its file', async () => {
      const { s, saved, aws } = setup(old);
      await expect(s.removeDimensionsImage('co1', 'p1')).resolves.toBeNull();
      expect(saved[0]).toMatchObject({
        dimensionsImageUrl: null,
        dimensionsImageStorageKey: null,
      });
      expect(aws.deleteKeys).toHaveBeenCalledWith([
        old.dimensionsImageStorageKey,
      ]);
    });

    it('does nothing when there is no diagram to remove', async () => {
      const { s, saved, aws } = setup(none);
      await s.removeDimensionsImage('co1', 'p1');
      expect(saved).toHaveLength(0);
      expect(aws.deleteKeys).not.toHaveBeenCalled();
    });
  });
});
