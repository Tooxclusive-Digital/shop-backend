import { parseClientCsv } from '../client-csv.parser';

/** One row of the client's own catalogue export, only the columns read. */
const row = (o: Partial<Record<string, string>>) => ({
  'PRODUCT NAME': '',
  CATEGORY: '',
  SUBCATEGORY: '',
  SIZE: '',
  COLOURS: '',
  'REGULAR PRICE': '',
  'SALE PRICE ': '',
  'WEIGHT (KG)': '',
  ...o,
});

describe('parseClientCsv', () => {
  it('groups a size block with several colours into one product', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'DELUXE COTTON BATH SHEET',
        CATEGORY: 'BATH LINEN',
        SUBCATEGORY: 'TOWELS',
        SIZE: '100 X 160CM',
        COLOURS: 'Asphalt',
        'REGULAR PRICE': '40,000',
        'WEIGHT (KG)': '1.06',
      }),
      row({ COLOURS: 'Black' }),
      row({ COLOURS: 'White' }),
      row({}), // spacer row between products
    ]);

    expect(products).toHaveLength(1);
    expect(products[0].name).toBe('Deluxe Cotton Bath Sheet');
    expect(products[0].category).toBe('BATH LINEN');
    expect(products[0].subcategory).toBe('TOWELS');
    expect(products[0].variants).toHaveLength(3);
    expect(products[0].variants.map((v) => v.colour)).toEqual([
      'Asphalt',
      'Black',
      'White',
    ]);
    // colour-only continuation rows inherit the head row's size/price.
    expect(products[0].variants.every((v) => v.size === '100 X 160CM')).toBe(
      true,
    );
    expect(products[0].variants.every((v) => v.regularPrice === '40000')).toBe(
      true,
    );
  });

  it('starts a new size block with its own price, resetting colours', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'VELUX BATHROBE',
        CATEGORY: 'BATH LINEN',
        SUBCATEGORY: 'BATHROBES',
        SIZE: 'Small / Medium',
        COLOURS: 'Ecru',
        'REGULAR PRICE': '55,000',
      }),
      row({ COLOURS: 'Oats' }),
      row({}),
      row({
        SIZE: 'Large / Extra Large',
        COLOURS: 'Ecru',
        'REGULAR PRICE': '55,000',
      }),
      row({ COLOURS: 'Oats' }),
    ]);

    expect(products[0].variants).toHaveLength(4);
    expect(products[0].variants.map((v) => `${v.size}/${v.colour}`)).toEqual([
      'Small / Medium/Ecru',
      'Small / Medium/Oats',
      'Large / Extra Large/Ecru',
      'Large / Extra Large/Oats',
    ]);
  });

  it('skips a category header with no products under it', () => {
    const { products } = parseClientCsv([
      row({ 'PRODUCT NAME': 'PERSONAL CARE' }), // no CATEGORY value
      row({ 'PRODUCT NAME': 'LAUNDRY' }),
    ]);

    expect(products).toHaveLength(0);
  });

  it('treats a product with no size and no colour as a single variant', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'BASIL BASKET',
        CATEGORY: 'STORAGE & ORGANIZATION',
        SUBCATEGORY: 'BASKETS',
        'REGULAR PRICE': '70,000',
        'WEIGHT (KG)': '3',
      }),
    ]);

    expect(products[0].variants).toHaveLength(1);
    expect(products[0].variants[0].size).toBeUndefined();
    expect(products[0].variants[0].colour).toBeUndefined();
  });

  it('reports a zero price rather than dropping the row', () => {
    const { products, warnings } = parseClientCsv([
      row({
        'PRODUCT NAME': 'LANES COTTON BEDDING SET',
        CATEGORY: 'BED LINEN',
        SUBCATEGORY: 'SHEETS & DUVET COVER SETS',
        SIZE: 'Grand King',
        'REGULAR PRICE': '270,000',
      }),
      row({ SIZE: 'Queen' }), // no price on this row in the source file
    ]);

    expect(products[0].variants).toHaveLength(2);
    expect(warnings.some((w) => w.kind === 'zero-price')).toBe(true);
  });

  it('folds immediately-repeated same-name rows into one product (GRANDEUR pattern)', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'GRANDEUR LUXURY BEDDING SET',
        CATEGORY: 'BED LINEN',
        SUBCATEGORY: 'SHEETS & DUVET COVER SETS',
        COLOURS: 'GRACE GARDEN',
        SIZE: 'King',
        'REGULAR PRICE': '380,000',
      }),
      row({
        'PRODUCT NAME': 'GRANDEUR LUXURY BEDDING SET',
        CATEGORY: 'BED LINEN',
        SUBCATEGORY: 'SHEETS & DUVET COVER SETS',
        COLOURS: 'ARCADIA BRASS',
        SIZE: 'King',
        'REGULAR PRICE': '380,000',
      }),
    ]);

    // The file repeats the full name/category on every pattern row instead
    // of using blank continuation rows like the rest of the catalogue —
    // treated as one product with Colour values for each pattern name,
    // per the decision to keep these as colour options rather than 11
    // separate products.
    expect(products).toHaveLength(1);
    expect(products[0].variants).toHaveLength(2);
    expect(products[0].variants.map((v) => v.colour)).toEqual([
      'Grace Garden',
      'Arcadia Brass',
    ]);
  });

  it('starts a new product when a repeated name is not adjacent to its own rows', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'DREAMLINE TENCEL BEDDING SET',
        CATEGORY: 'BED LINEN',
        SUBCATEGORY: 'SHEETS & DUVET COVER SETS',
        SIZE: 'Grand King',
        'REGULAR PRICE': '200,000',
      }),
      row({ SIZE: 'King', 'REGULAR PRICE': '180,000' }),
      row({}),
      row({
        'PRODUCT NAME': 'DREAMLINE TENCEL BEDDING SET',
        CATEGORY: 'BED LINEN',
        SUBCATEGORY: 'SHEETS & DUVET COVER SETS',
        SIZE: 'Grand King',
        'REGULAR PRICE': '200,000',
      }),
      row({ SIZE: 'King', 'REGULAR PRICE': '180,000' }),
    ]);

    // The real BED file has this exact product duplicated verbatim later
    // in the sheet — a data-entry duplicate, not a continuation of the
    // first block (a spacer row sits between them) — so it becomes two
    // separate products, left for a human to dedupe rather than silently
    // merged or dropped.
    expect(products).toHaveLength(2);
    expect(products[0].handle).not.toBe(products[1].handle);
  });

  it('ignores a fully blank row between products', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'A',
        CATEGORY: 'BATH LINEN',
        'REGULAR PRICE': '1,000',
      }),
      row({}),
      row({
        'PRODUCT NAME': 'B',
        CATEGORY: 'BATH LINEN',
        'REGULAR PRICE': '2,000',
      }),
    ]);

    expect(products).toHaveLength(2);
  });

  it('rejects nothing at the parser level for an empty file', () => {
    expect(parseClientCsv([]).products).toEqual([]);
  });

  it('title-cases the product name and pure-word size/colour values', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'VELUX BATHROBE',
        CATEGORY: 'BATH LINEN',
        SUBCATEGORY: 'BATHROBES',
        SIZE: 'SMALL / MEDIUM',
        COLOURS: 'NAVY BLUE',
        'REGULAR PRICE': '55,000',
      }),
    ]);

    expect(products[0].name).toBe('Velux Bathrobe');
    expect(products[0].variants[0].size).toBe('Small / Medium');
    expect(products[0].variants[0].colour).toBe('Navy Blue');
  });

  it('leaves a size with digits untouched rather than mangling its units', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'DELUXE COTTON BATH SHEET',
        CATEGORY: 'BATH LINEN',
        SUBCATEGORY: 'TOWELS',
        SIZE: '100 X 160CM',
        COLOURS: 'ASPHALT',
        'REGULAR PRICE': '40,000',
      }),
    ]);

    // Title-casing "100 X 160CM" would produce "100 X 160Cm", which is
    // worse than the original — anything with a digit is left as-is.
    expect(products[0].variants[0].size).toBe('100 X 160CM');
  });

  it('keeps a short all-caps size abbreviation intact', () => {
    const { products } = parseClientCsv([
      row({
        'PRODUCT NAME': 'SUBLIME MEMORY FOAM MATTRESS',
        CATEGORY: 'MATTRESS',
        SUBCATEGORY: 'MATTRESS',
        COLOURS: '',
        SIZE: 'UK KING',
        'REGULAR PRICE': '1,360,000',
      }),
    ]);

    // "UK" and "US" read as shouting if folded to "Uk"/"Us".
    expect(products[0].variants[0].size).toBe('UK King');
  });
});
