import {
  OnlineOriginCandidate,
  planHolds,
  rankOnlineOrigins,
} from '../online-origin';

// Serene's shape: a Lagos warehouse and shops in Lekki and Abuja.
const warehouse: OnlineOriginCandidate = {
  id: 'warehouse',
  type: 'warehouse',
  region: 'LAGOS',
};
const lekki: OnlineOriginCandidate = {
  id: 'lekki',
  type: 'retail',
  region: 'Lagos',
};
const abuja: OnlineOriginCandidate = {
  id: 'abuja',
  type: 'retail',
  region: 'Abuja Federal Capital Territory',
};

const stock = (
  byLocation: Record<string, Record<string, number>>,
): Map<string, Map<string, number>> =>
  new Map(
    Object.entries(byLocation).map(([id, v]) => [
      id,
      new Map(Object.entries(v)),
    ]),
  );

const need = (byVariant: Record<string, number>) =>
  new Map(Object.entries(byVariant));

const order = (choices: { locationId: string }[]) =>
  choices.map((c) => c.locationId);

describe('rankOnlineOrigins', () => {
  it('sends an Abuja order from the Abuja shop when it has everything', () => {
    const ranked = rankOnlineOrigins(
      [warehouse, lekki, abuja],
      stock({
        warehouse: { towel: 50 },
        lekki: { towel: 5 },
        abuja: { towel: 2 },
      }),
      need({ towel: 2 }),
      'FCT',
    );

    expect(ranked[0]).toEqual({ locationId: 'abuja', fillsAll: true });
  });

  it('matches the state however it was spelled', () => {
    const ranked = rankOnlineOrigins(
      [warehouse, abuja],
      stock({ warehouse: { towel: 50 }, abuja: { towel: 2 } }),
      need({ towel: 1 }),
      'Abuja',
    );

    expect(ranked[0].locationId).toBe('abuja');
  });

  it("falls back from the customer's state to a location that has the whole order", () => {
    const ranked = rankOnlineOrigins(
      [warehouse, abuja],
      stock({
        warehouse: { towel: 50, robe: 3 },
        abuja: { towel: 2 },
      }),
      need({ towel: 1, robe: 1 }),
      'FCT',
    );

    expect(ranked).toEqual([
      { locationId: 'warehouse', fillsAll: true },
      { locationId: 'abuja', fillsAll: false },
    ]);
  });

  it('puts the warehouse before a shop in the same state', () => {
    const ranked = rankOnlineOrigins(
      [lekki, warehouse],
      stock({ warehouse: { towel: 1 }, lekki: { towel: 40 } }),
      need({ towel: 1 }),
      'Lagos',
    );

    expect(order(ranked)).toEqual(['warehouse', 'lekki']);
  });

  it('then prefers the most stock left over', () => {
    const otherShop = { ...lekki, id: 'ikeja' };
    const ranked = rankOnlineOrigins(
      [lekki, otherShop],
      stock({ lekki: { towel: 2 }, ikeja: { towel: 9 } }),
      need({ towel: 2 }),
      'Lagos',
    );

    expect(order(ranked)).toEqual(['ikeja', 'lekki']);
  });

  it('ranks warehouse first when there is no address yet', () => {
    const ranked = rankOnlineOrigins(
      [abuja, lekki, warehouse],
      new Map(),
      new Map(),
    );

    expect(order(ranked)).toEqual(['warehouse', 'abuja', 'lekki']);
    expect(ranked.every((c) => c.fillsAll)).toBe(true);
  });

  it('still ranks every location when none has the whole order', () => {
    const ranked = rankOnlineOrigins(
      [warehouse, abuja],
      stock({ warehouse: { towel: 1 }, abuja: { towel: 3 } }),
      need({ towel: 5 }),
      'FCT',
    );

    expect(ranked).toEqual([
      { locationId: 'abuja', fillsAll: false },
      { locationId: 'warehouse', fillsAll: false },
    ]);
  });
});

describe('planHolds', () => {
  const at = (rows: Record<string, Record<string, number>>) =>
    new Map(
      Object.entries(rows).map(([loc, v]) => [loc, new Map(Object.entries(v))]),
    );
  const places = [
    { id: 'warehouse', type: 'warehouse', region: 'Lagos' },
    { id: 'lekki', type: 'shop', region: 'Lagos' },
    { id: 'abuja', type: 'shop', region: 'FCT' },
  ];

  it('holds everything where it ships from when that place has it', () => {
    const plan = planHolds(
      'warehouse',
      places,
      at({ warehouse: { rug: 6 }, lekki: { rug: 4 } }),
      new Map([['rug', 2]]),
    );
    expect(plan.holds).toEqual([
      { locationId: 'warehouse', variantId: 'rug', quantity: 2 },
    ]);
    expect(plan.short).toEqual([]);
  });

  it('holds the rest elsewhere, nearest first, to be brought over', () => {
    // A mixed cart: the warehouse has some throws, Lekki the hand wash,
    // Abuja the only bedding.
    const plan = planHolds(
      'warehouse',
      places,
      at({
        warehouse: { throw: 2 },
        lekki: { throw: 1, wash: 6 },
        abuja: { throw: 5, bedding: 2 },
      }),
      new Map([
        ['throw', 3],
        ['wash', 1],
        ['bedding', 1],
      ]),
    );
    expect(plan.holds).toEqual([
      { locationId: 'warehouse', variantId: 'throw', quantity: 2 },
      // Lekki before Abuja for the last throw: same state as the warehouse.
      { locationId: 'lekki', variantId: 'throw', quantity: 1 },
      { locationId: 'lekki', variantId: 'wash', quantity: 1 },
      { locationId: 'abuja', variantId: 'bedding', quantity: 1 },
    ]);
    expect(plan.short).toEqual([]);
  });

  it('says what none of them has', () => {
    const plan = planHolds(
      'warehouse',
      places,
      at({ warehouse: { topper: 1 }, lekki: { topper: -1 } }),
      new Map([['topper', 3]]),
    );
    expect(plan.holds).toEqual([
      { locationId: 'warehouse', variantId: 'topper', quantity: 1 },
    ]);
    expect(plan.short).toEqual([{ variantId: 'topper', quantity: 2 }]);
  });
});
