import { ProductColorsService } from '../product-colors.service';
import { BadRequestException, ConflictException } from '@nestjs/common';

/**
 * The normalisation and dedup rules are the whole point of this service,
 * and both are pure — they are exercised directly rather than through a
 * mocked query builder, which would test Drizzle more than the rules.
 */
describe('ProductColorsService', () => {
  const make = (overrides: Partial<ProductColorsService> = {}) => {
    const svc = new ProductColorsService(
      null as any,
      { bumpCompanyVersion: jest.fn() } as any,
      { logAction: jest.fn() } as any,
    );
    Object.assign(svc, overrides);
    return svc;
  };

  describe('hex normalisation', () => {
    const norm = (v: string) => (make() as any).normalizeHex(v);

    it('upcases so #5c011a and #5C011A are one value', () => {
      expect(norm('#5c011a')).toBe('#5C011A');
    });

    it('expands shorthand to the long form', () => {
      expect(norm('#fff')).toBe('#FFFFFF');
      expect(norm('#0A3')).toBe('#00AA33');
    });

    it('trims surrounding whitespace', () => {
      expect(norm('  #ABCDEF  ')).toBe('#ABCDEF');
    });

    it('rejects anything that is not a hex colour', () => {
      for (const bad of ['red', '5C011A', '#12345', '#GGGGGG', '']) {
        expect(() => norm(bad)).toThrow(BadRequestException);
      }
    });
  });

  describe('name normalisation', () => {
    const norm = (v: string) => (make() as any).normalizeName(v);

    it('collapses internal whitespace', () => {
      expect(norm('Navy   Blue')).toBe('Navy Blue');
    });

    it('trims', () => {
      expect(norm('  Bordeaux ')).toBe('Bordeaux');
    });

    it('rejects an empty name', () => {
      expect(() => norm('   ')).toThrow(BadRequestException);
    });
  });

  describe('createColor', () => {
    it('returns the existing colour instead of creating a second one', async () => {
      const existing = { id: 'c1', name: 'Red', hex: '#FF0000' };
      const svc = make({ findByName: jest.fn().mockResolvedValue(existing) });

      const result = await svc.createColor('co1', {
        name: 'red',
        hex: '#EE0000',
      });

      // The merchant asked for a colour they already own — not an error,
      // and emphatically not a second red.
      expect(result).toEqual({ color: existing, created: false });
    });

    it('validates the hex before looking anything up', async () => {
      const findByName = jest.fn();
      const svc = make({ findByName });

      await expect(
        svc.createColor('co1', { name: 'Nope', hex: 'not-a-colour' }),
      ).rejects.toThrow(BadRequestException);

      expect(findByName).not.toHaveBeenCalled();
    });
  });

  describe('updateColor', () => {
    it('refuses a rename that collides with another colour', async () => {
      const svc = make({
        findByIdOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 'c1', name: 'Red', hex: '#FF0000' }),
        findByName: jest
          .fn()
          .mockResolvedValue({ id: 'c2', name: 'Blue', hex: '#0000FF' }),
      });

      await expect(
        svc.updateColor('co1', 'c1', { name: 'Blue' }),
      ).rejects.toThrow(ConflictException);
    });

    it('allows a rename that resolves to the same row', async () => {
      const self = { id: 'c1', name: 'Red', hex: '#FF0000' };
      const updated = { ...self, name: 'RED' };

      const svc = make({
        findByIdOrThrow: jest.fn().mockResolvedValue(self),
        findByName: jest.fn().mockResolvedValue(self),
      });

      // Casing-only change: the collision check must not trip on itself.
      (svc as any).db = {
        update: () => ({
          set: () => ({
            where: () => ({
              returning: () => ({ execute: async () => [updated] }),
            }),
          }),
        }),
      };

      await expect(
        svc.updateColor('co1', 'c1', { name: 'RED' }),
      ).resolves.toEqual(updated);
    });
  });
});
