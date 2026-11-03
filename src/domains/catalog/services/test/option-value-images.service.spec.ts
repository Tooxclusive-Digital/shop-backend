import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OptionValueImagesService } from '../option-value-images.service';
import { MAX_VARIABLE_PRODUCT_PHOTOS } from '../../utils/product-media';

/**
 * The ids in a tagging request all arrive from a client, so the
 * ownership checks are the whole point of this service: an
 * optionValueId belonging to another company's product, or an imageId
 * from a different product, would otherwise be written happily and
 * render a gallery the merchant never uploaded.
 *
 * The query builder is stubbed rather than mocked deeply — what is
 * being tested is which branch runs, not that Drizzle composes SQL.
 */
describe('OptionValueImagesService', () => {
  const make = (overrides: Partial<Record<string, unknown>> = {}) => {
    const svc = Object.create(
      OptionValueImagesService.prototype,
    ) as OptionValueImagesService;
    Object.assign(svc, {
      cache: { bumpCompanyVersion: jest.fn() },
      auditService: { logAction: jest.fn() },
      ...overrides,
    });
    return svc;
  };

  /** A chainable select() stub resolving to `rows`. */
  const selectReturning = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['from', 'innerJoin', 'where', 'orderBy', 'limit']) {
      chain[m] = () => chain;
    }
    chain.execute = async () => rows;
    return () => chain;
  };

  const input = {
    optionValueId: 'val-navy',
    imageIds: ['img-1', 'img-2'],
  };

  it('rejects more images than a value can hold', async () => {
    const svc = make();
    (svc as any).assertProductBelongsToCompany = jest.fn();

    await expect(
      svc.replaceForOptionValue('co-1', 'prod-1', {
        optionValueId: 'val-navy',
        imageIds: Array.from(
          { length: MAX_VARIABLE_PRODUCT_PHOTOS + 1 },
          (_, i) => `img-${i}`,
        ),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects an option value that is not on this product', async () => {
    const svc = make({ db: { select: selectReturning([]) } });
    (svc as any).assertProductBelongsToCompany = jest.fn();

    await expect(
      svc.replaceForOptionValue('co-1', 'prod-1', input),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects images that belong to a different product', async () => {
    let call = 0;
    const db = {
      select: () => {
        call += 1;
        // 1st: the option value lookup succeeds.
        // 2nd: only one of the two images is owned by this product.
        const rows =
          call === 1 ? [{ id: 'val-navy', value: 'Navy' }] : [{ id: 'img-1' }];
        return selectReturning(rows)();
      },
    };
    const svc = make({ db });
    (svc as any).assertProductBelongsToCompany = jest.fn();

    await expect(
      svc.replaceForOptionValue('co-1', 'prod-1', input),
    ).rejects.toThrow(/do not belong to this product/i);
  });

  it('writes positions in the order the images were given', async () => {
    let inserted: any[] = [];
    const tx = {
      delete: () => ({ where: () => ({ execute: async () => undefined }) }),
      insert: () => ({
        values: (rows: any[]) => {
          inserted = rows;
          return { returning: () => ({ execute: async () => rows }) };
        },
      }),
    };

    let call = 0;
    const db = {
      select: () => {
        call += 1;
        const rows =
          call === 1
            ? [{ id: 'val-navy', value: 'Navy' }]
            : [{ id: 'img-1' }, { id: 'img-2' }];
        return selectReturning(rows)();
      },
      transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const svc = make({ db });
    (svc as any).assertProductBelongsToCompany = jest.fn();

    await svc.replaceForOptionValue('co-1', 'prod-1', input);

    // 1-based, matching the collections reorder convention — and the
    // order the merchant dragged them into.
    expect(inserted.map((r) => [r.imageId, r.position])).toEqual([
      ['img-1', 1],
      ['img-2', 2],
    ]);
  });

  it('accepts an empty list as "untag everything"', async () => {
    let insertCalled = false;
    const tx = {
      delete: () => ({ where: () => ({ execute: async () => undefined }) }),
      insert: () => {
        insertCalled = true;
        return {
          values: () => ({ returning: () => ({ execute: async () => [] }) }),
        };
      },
    };
    const db = {
      select: selectReturning([{ id: 'val-navy', value: 'Navy' }]),
      transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const svc = make({ db });
    (svc as any).assertProductBelongsToCompany = jest.fn();

    const result = await svc.replaceForOptionValue('co-1', 'prod-1', {
      optionValueId: 'val-navy',
      imageIds: [],
    });

    // The delete still runs — that is what clears the tagging — but
    // there is nothing to insert.
    expect(insertCalled).toBe(false);
    expect(result).toEqual([]);
  });

  it('de-duplicates a repeated image rather than failing the unique index', async () => {
    let inserted: any[] = [];
    const tx = {
      delete: () => ({ where: () => ({ execute: async () => undefined }) }),
      insert: () => ({
        values: (rows: any[]) => {
          inserted = rows;
          return { returning: () => ({ execute: async () => rows }) };
        },
      }),
    };
    let call = 0;
    const db = {
      select: () => {
        call += 1;
        const rows =
          call === 1 ? [{ id: 'val-navy', value: 'Navy' }] : [{ id: 'img-1' }];
        return selectReturning(rows)();
      },
      transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    };
    const svc = make({ db });
    (svc as any).assertProductBelongsToCompany = jest.fn();

    await svc.replaceForOptionValue('co-1', 'prod-1', {
      optionValueId: 'val-navy',
      imageIds: ['img-1', 'img-1'],
    });

    expect(inserted).toHaveLength(1);
  });

  describe('listForProduct', () => {
    it('groups rows by option value, preserving position order', async () => {
      const db = {
        select: selectReturning([
          {
            optionValueId: 'val-navy',
            imageId: 'i1',
            url: 'u1',
            altText: 'Navy front',
          },
          {
            optionValueId: 'val-navy',
            imageId: 'i2',
            url: 'u2',
            altText: null,
          },
          {
            optionValueId: 'val-clay',
            imageId: 'i3',
            url: 'u3',
            altText: null,
          },
        ]),
      };
      const svc = make({ db });

      const out = await svc.listForProduct('co-1', 'prod-1');

      expect(Object.keys(out)).toEqual(['val-navy', 'val-clay']);
      expect(out['val-navy'].map((i) => i.id)).toEqual(['i1', 'i2']);
      expect(out['val-clay']).toHaveLength(1);
    });

    it('returns an empty map for a product with no tagging', async () => {
      const svc = make({ db: { select: selectReturning([]) } });
      expect(await svc.listForProduct('co-1', 'prod-1')).toEqual({});
    });
  });
});
