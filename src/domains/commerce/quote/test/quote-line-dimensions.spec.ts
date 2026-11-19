import { dimensionsLabel, withDimensions } from '../quote-line-dimensions';

describe('dimensionsLabel', () => {
  it('prints length, width and height as the variant has them', () => {
    expect(
      dimensionsLabel({ length: '200.00', width: '180.00', height: '30.50' }),
    ).toBe('L 200 × W 180 × H 30.5 cm');
  });

  it('prints only the sides that are set', () => {
    expect(dimensionsLabel({ length: '300', width: '200', height: null })).toBe(
      'L 300 × W 200 cm',
    );
    expect(dimensionsLabel({ length: null, width: '', height: 45 })).toBe(
      'H 45 cm',
    );
  });

  it("prints the variant's own unit, and cm for sizes from before units", () => {
    expect(
      dimensionsLabel({
        length: '75',
        width: '72',
        height: '12',
        dimensionUnit: 'in',
      }),
    ).toBe('L 75 × W 72 × H 12 in');
    expect(
      dimensionsLabel({
        length: '10',
        width: '8',
        height: null,
        dimensionUnit: 'ft',
      }),
    ).toBe('L 10 × W 8 ft');
    expect(
      dimensionsLabel({
        length: '2',
        width: null,
        height: null,
        dimensionUnit: 'yards',
      }),
    ).toBe('L 2 cm');
  });

  it('has no line for a variant without dimensions', () => {
    expect(dimensionsLabel({ length: null, width: null, height: null })).toBe(
      null,
    );
    expect(dimensionsLabel({ length: '0.00', width: '0', height: null })).toBe(
      null,
    );
  });
});

describe('withDimensions', () => {
  function fakeDb(rows: Record<string, unknown>[]) {
    const select = jest.fn(() => {
      const q: any = {
        from: () => q,
        where: () => q,
        execute: async () => rows,
      };
      return q;
    });
    return { select };
  }

  it("adds each line's variant dimensions, and none to a custom line", async () => {
    const db = fakeDb([
      {
        id: 'v1',
        length: '200.00',
        width: '180.00',
        height: '30.00',
        dimensionUnit: 'cm',
      },
      {
        id: 'v2',
        length: null,
        width: null,
        height: null,
        dimensionUnit: 'cm',
      },
      {
        id: 'v3',
        length: '75.00',
        width: '72.00',
        height: null,
        dimensionUnit: 'in',
      },
    ]);
    const lines = await withDimensions(db as never, [
      { id: 'a', variantId: 'v1' },
      { id: 'b', variantId: 'v2' },
      { id: 'c', variantId: null },
      { id: 'd', variantId: 'v3' },
    ]);
    expect(lines).toEqual([
      { id: 'a', variantId: 'v1', dimensions: 'L 200 × W 180 × H 30 cm' },
      { id: 'b', variantId: 'v2', dimensions: null },
      { id: 'c', variantId: null, dimensions: null },
      { id: 'd', variantId: 'v3', dimensions: 'L 75 × W 72 in' },
    ]);
  });

  it("doesn't query when no line has a variant", async () => {
    const db = fakeDb([]);
    const lines = await withDimensions(db as never, [
      { id: 'c', variantId: null },
    ]);
    expect(db.select).not.toHaveBeenCalled();
    expect(lines).toEqual([{ id: 'c', variantId: null, dimensions: null }]);
  });
});
