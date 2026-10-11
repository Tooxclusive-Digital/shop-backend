import { BadRequestException } from '@nestjs/common';
import {
  findWeightTier,
  normalizeFreeShippingThreshold,
  normalizeWeightTiers,
  resolveShippingOptionPrice,
  totalWeightGrams,
} from '../pricing/shipping-option-pricing';

describe('normalizeWeightTiers', () => {
  it('turns "up to" bands into contiguous inclusive gram ranges', () => {
    const rows = normalizeWeightTiers([
      { maxWeightKg: 2, amount: 1500 },
      { maxWeightKg: 5, amount: 2500 },
      { maxWeightKg: null, amount: 4000 },
    ]);

    expect(rows).toEqual([
      {
        minWeightGrams: 0,
        maxWeightGrams: 2000,
        amount: '1500.00',
        sortOrder: 0,
      },
      {
        minWeightGrams: 2001,
        maxWeightGrams: 5000,
        amount: '2500.00',
        sortOrder: 1,
      },
      {
        minWeightGrams: 5001,
        maxWeightGrams: null,
        amount: '4000.00',
        sortOrder: 2,
      },
    ]);
  });

  it('sorts bands sent out of order, catch-all last', () => {
    const rows = normalizeWeightTiers([
      { maxWeightKg: null, amount: 4000 },
      { maxWeightKg: 5, amount: 2500 },
      { maxWeightKg: 2, amount: 1500 },
    ]);
    expect(rows.map((r) => r.maxWeightGrams)).toEqual([2000, 5000, null]);
  });

  it('accepts string inputs from form fields', () => {
    const rows = normalizeWeightTiers([
      { maxWeightKg: '1.5', amount: '999.999' },
    ]);
    expect(rows[0]).toMatchObject({ maxWeightGrams: 1500, amount: '1000.00' });
  });

  it.each([
    [[], 'at least one'],
    [[{ maxWeightKg: 0, amount: 100 }], 'more than 0 kg'],
    [[{ maxWeightKg: 2, amount: -1 }], 'price of 0 or more'],
    [
      [
        { maxWeightKg: null, amount: 1 },
        { maxWeightKg: null, amount: 2 },
      ],
      'anything heavier',
    ],
    [
      [
        { maxWeightKg: 2, amount: 1 },
        { maxWeightKg: 2, amount: 2 },
      ],
      'different "up to" weight',
    ],
  ])('rejects invalid bands %#', (input, message) => {
    expect(() => normalizeWeightTiers(input as any)).toThrow(
      BadRequestException,
    );
    expect(() => normalizeWeightTiers(input as any)).toThrow(message as string);
  });
});

describe('normalizeFreeShippingThreshold', () => {
  it('clears on empty values', () => {
    expect(normalizeFreeShippingThreshold(null)).toBeNull();
    expect(normalizeFreeShippingThreshold(undefined)).toBeNull();
    expect(normalizeFreeShippingThreshold('')).toBeNull();
  });

  it('stores a positive amount as money', () => {
    expect(normalizeFreeShippingThreshold(200000)).toBe('200000.00');
  });

  it('rejects zero or negative amounts', () => {
    expect(() => normalizeFreeShippingThreshold(0)).toThrow(
      BadRequestException,
    );
    expect(() => normalizeFreeShippingThreshold(-5)).toThrow(
      BadRequestException,
    );
  });
});

describe('totalWeightGrams', () => {
  it('sums kg weights times quantity, treating missing weights as 0', () => {
    expect(
      totalWeightGrams([
        { weightKg: '3.09', quantity: 2 },
        { weightKg: null, quantity: 5 },
        { weightKg: 0.4, quantity: 1 },
      ]),
    ).toBe(6180 + 400);
  });
});

describe('findWeightTier', () => {
  const tiers = normalizeWeightTiers([
    { maxWeightKg: 2, amount: 1500 },
    { maxWeightKg: 5, amount: 2500 },
  ]).map((t, i) => ({ ...t, id: `t${i}` }));

  it('includes both band edges', () => {
    expect(findWeightTier(tiers, 0)?.id).toBe('t0');
    expect(findWeightTier(tiers, 2000)?.id).toBe('t0');
    expect(findWeightTier(tiers, 2001)?.id).toBe('t1');
    expect(findWeightTier(tiers, 5000)?.id).toBe('t1');
  });

  it('returns null above a capped top band', () => {
    expect(findWeightTier(tiers, 5001)).toBeNull();
  });
});

describe('resolveShippingOptionPrice', () => {
  const flat = {
    price: '3000.00',
    pricingMode: 'flat',
    freeShippingThreshold: null,
  };
  const weightTiers = normalizeWeightTiers([
    { maxWeightKg: 2, amount: 1500 },
    { maxWeightKg: null, amount: 4000 },
  ]).map((t, i) => ({ ...t, id: `t${i}` }));

  it('charges the flat price in flat mode', () => {
    expect(
      resolveShippingOptionPrice(flat, [], {
        totalWeightGrams: 99999,
        orderSubtotal: 1000,
      }),
    ).toEqual({
      available: true,
      price: '3000.00',
      basePrice: '3000.00',
      freeByThreshold: false,
      tierId: null,
    });
  });

  it('charges the matching band in weight mode, ignoring the flat price', () => {
    const r = resolveShippingOptionPrice(
      { ...flat, pricingMode: 'weight' },
      weightTiers,
      { totalWeightGrams: 7000, orderSubtotal: 1000 },
    );
    expect(r).toMatchObject({
      available: true,
      price: '4000.00',
      tierId: 't1',
    });
  });

  it('is unavailable when no band covers the order weight', () => {
    const capped = normalizeWeightTiers([{ maxWeightKg: 2, amount: 1500 }]);
    expect(
      resolveShippingOptionPrice({ ...flat, pricingMode: 'weight' }, capped, {
        totalWeightGrams: 2500,
        orderSubtotal: 1000,
      }),
    ).toEqual({ available: false, reason: 'no_matching_weight_tier' });
  });

  it('makes shipping free at or above the threshold, in either mode', () => {
    const threshold = { freeShippingThreshold: '200000.00' };

    expect(
      resolveShippingOptionPrice({ ...flat, ...threshold }, [], {
        totalWeightGrams: 0,
        orderSubtotal: 200000,
      }),
    ).toMatchObject({
      price: '0.00',
      basePrice: '3000.00',
      freeByThreshold: true,
    });

    expect(
      resolveShippingOptionPrice(
        { ...flat, ...threshold, pricingMode: 'weight' },
        weightTiers,
        { totalWeightGrams: 7000, orderSubtotal: 250000 },
      ),
    ).toMatchObject({
      price: '0.00',
      basePrice: '4000.00',
      freeByThreshold: true,
      tierId: 't1',
    });
  });

  it('charges normally just below the threshold', () => {
    expect(
      resolveShippingOptionPrice(
        { ...flat, freeShippingThreshold: '200000.00' },
        [],
        { totalWeightGrams: 0, orderSubtotal: 199999.99 },
      ),
    ).toMatchObject({ price: '3000.00', freeByThreshold: false });
  });
});
