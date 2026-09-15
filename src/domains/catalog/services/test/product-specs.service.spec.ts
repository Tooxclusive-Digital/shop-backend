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
});
