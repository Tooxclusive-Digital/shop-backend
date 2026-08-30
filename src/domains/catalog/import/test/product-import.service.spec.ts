import { ProductImportService } from '../product-import.service';

/** One row of a Shopify export, with only the columns the parser reads. */
const row = (o: Partial<Record<string, string>>) => ({
  Handle: '',
  Title: '',
  Vendor: '',
  Published: '',
  'Option1 Name': '',
  'Option1 Value': '',
  'Option2 Name': '',
  'Option2 Value': '',
  'Option3 Name': '',
  'Option3 Value': '',
  'Variant Grams': '',
  'Variant Price': '',
  'Variant Taxable': '',
  'Variant Requires Shipping': '',
  'Image Src': '',
  Status: '',
  ...o,
});

describe('ProductImportService.buildPlan', () => {
  const svc = new ProductImportService(null as any, null as any, null as any);
  const STORE = 'store-uuid-123';

  it('carries the storeId given by the admin onto the plan', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'a',
          Title: 'A',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '100',
        }),
      ],
      STORE,
    );
    expect(plan.storeId).toBe(STORE);
  });

  it('skips drafts and archived, imports active', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'd',
          Title: 'Draft',
          Published: 'FALSE',
          Status: 'draft',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '0',
        }),
        row({
          Handle: 'x',
          Title: 'Archived',
          Published: 'FALSE',
          Status: 'archived',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '55000',
        }),
        row({
          Handle: 'a',
          Title: 'Active',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '55000',
        }),
      ],
      STORE,
    );

    expect(plan.willImport.map((p) => p.handle)).toEqual(['a']);
    expect(plan.skipped.map((s) => s.reason).sort()).toEqual([
      'Archived in Shopify',
      'Draft in Shopify',
    ]);
  });

  it('imports an unpublished active product as a draft rather than dropping it', () => {
    // Published is storefront visibility, not whether the product is real —
    // 16 products in the LSA export are active but toggled off, and they
    // carry real prices and variants.
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'tension-rods',
          Title: 'Tension Rods',
          Published: 'FALSE',
          Status: 'active',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '16000',
        }),
      ],
      STORE,
    );

    expect(plan.skipped).toHaveLength(0);
    expect(plan.willImport[0]).toMatchObject({
      handle: 'tension-rods',
      status: 'draft',
    });
  });

  it('groups repeated handles into one product with its variants', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'silhoutte',
          Title: 'Silhoutte',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Size',
          'Option1 Value': 'Grand King',
          'Option2 Name': 'Colour',
          'Option2 Value': 'Plum',
          'Variant Price': '250000',
        }),
        row({
          Handle: 'silhoutte',
          'Option1 Value': 'King',
          'Option2 Value': 'Plum',
          'Variant Price': '230000',
        }),
        row({ Handle: 'silhoutte', 'Image Src': 'https://cdn/x.jpg' }),
      ],
      STORE,
    );

    expect(plan.willImport).toHaveLength(1);
    expect(plan.willImport[0].variantCount).toBe(2);
    expect(plan.willImport[0].optionNames).toEqual(['Size', 'Colour']);
    expect(plan.totals.imageOnlyRowsIgnored).toBe(1);
  });

  it('keeps a zero price as 0 and reports it', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'velux',
          Title: 'Velux',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Size',
          'Option1 Value': 'Bath',
          'Variant Price': '30000',
        }),
        row({ Handle: 'velux', 'Option1 Value': 'Hand', 'Variant Price': '0' }),
      ],
      STORE,
    );

    expect(plan.willImport[0].variantCount).toBe(2);
    expect(plan.warnings.filter((w) => w.kind === 'zero-price')).toHaveLength(
      1,
    );
  });

  it('repairs a title mangled by the export encoding', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 't',
          Title: 'Teatro DiamantÃ© Diffuser',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Title',
          'Option1 Value': 'Default Title',
          'Variant Price': '380000',
        }),
      ],
      STORE,
    );

    expect(plan.willImport[0].title).toBe('Teatro Diamanté Diffuser');
    expect(plan.warnings.some((w) => w.kind === 'mojibake-title')).toBe(true);
  });

  it('flags an option spelled inconsistently across products', () => {
    const plan = svc.buildPlan(
      [
        row({
          Handle: 'a',
          Title: 'A',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Size',
          'Option1 Value': 'King',
          'Variant Price': '1',
        }),
        row({
          Handle: 'b',
          Title: 'B',
          Published: 'TRUE',
          Status: 'active',
          'Option1 Name': 'Sizes',
          'Option1 Value': 'King',
          'Variant Price': '1',
        }),
      ],
      STORE,
    );

    const drift = plan.warnings.find((w) => w.kind === 'option-name-drift');
    expect(drift?.detail).toContain('Size');
    expect(drift?.detail).toContain('Sizes');
  });

  it('rejects an empty file rather than reporting a successful no-op', () => {
    expect(() => svc.buildPlan([], STORE)).toThrow('No rows provided.');
  });
});
