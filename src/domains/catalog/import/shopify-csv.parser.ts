/**
 * Groups a Shopify product export into products with their variants.
 *
 * Shopify repeats the Handle down consecutive rows: the first carries the
 * product fields, later ones carry only a variant, and some carry only an
 * extra image. Reassembling that is the whole job here — the shape it
 * produces maps 1:1 onto our products/product_options/product_variants,
 * because option1..3 and their positions already match Shopify's model.
 */

export type ParsedVariant = {
  /** Source row number (1-based, excluding the header) for error reporting. */
  rowNumber: number;
  option1?: string;
  option2?: string;
  option3?: string;
  /** Major units, as written in the file. Blank/absent becomes "0". */
  regularPrice: string;
  weight?: string;
  taxable: boolean;
  requiresShipping: boolean;
};

export type ParsedProduct = {
  handle: string;
  title: string;
  /** Shopify's values (draft/active/archived) are also ours — no mapping. */
  status: 'draft' | 'active' | 'archived';
  published: boolean;
  vendor?: string;
  /** Option names by position, e.g. ["Size", "Colour"]. */
  optionNames: string[];
  variants: ParsedVariant[];
};

export type ParseWarning = {
  handle: string;
  kind:
    | 'no-variants'
    | 'zero-price'
    | 'mojibake-title'
    | 'option-name-drift'
    | 'missing-title';
  detail: string;
};

export type ParseResult = {
  products: ParsedProduct[];
  warnings: ParseWarning[];
  /** Rows that carried only an image, counted but not imported. */
  imageOnlyRows: number;
};

/**
 * Sequences that only appear when UTF-8 was decoded as Latin-1. Two of the
 * titles in the LSA export carry them (DiamantÃ©, PrivÃ¨), so they are
 * repaired rather than imported wrong.
 */
const MOJIBAKE = /Ã[©¨¡ª«¬­®¯°±²³´µ]|â€|Â[ ¦§¨©]|â¦/;

function repairMojibake(value: string): string {
  if (!MOJIBAKE.test(value)) return value;
  try {
    // The bytes are intact; they were just decoded with the wrong table.
    return Buffer.from(value, 'latin1').toString('utf8');
  } catch {
    return value;
  }
}

const norm = (v: unknown) => String(v ?? '').trim();
const isTrue = (v: unknown) => /^true$/i.test(norm(v));

/**
 * Shopify's own header is "Handle", but an export that has been through
 * Excel can arrive with that cell blanked. The column is always first, so
 * fall back to position rather than failing the whole upload.
 */
function readHandle(row: Record<string, any>, firstKey: string): string {
  return norm(row.Handle ?? row[firstKey]);
}

export function parseShopifyCsv(rows: Record<string, any>[]): ParseResult {
  const warnings: ParseWarning[] = [];
  let imageOnlyRows = 0;

  if (!rows.length) return { products: [], warnings, imageOnlyRows };

  const firstKey = Object.keys(rows[0])[0];

  // Group first: a product's rows are contiguous in practice, but grouping
  // by handle rather than by adjacency survives a re-sorted file.
  const groups = new Map<string, { row: Record<string, any>; n: number }[]>();
  rows.forEach((row, i) => {
    const handle = readHandle(row, firstKey);
    if (!handle) return;
    if (!groups.has(handle)) groups.set(handle, []);
    groups.get(handle)!.push({ row, n: i + 1 });
  });

  const products: ParsedProduct[] = [];

  for (const [handle, entries] of groups) {
    const head = entries.find((e) => norm(e.row.Title))?.row;
    if (!head) {
      warnings.push({
        handle,
        kind: 'missing-title',
        detail: 'No row for this handle carries a Title; skipped.',
      });
      continue;
    }

    // Option names live only on the head row; values repeat per variant.
    const optionNames = [
      norm(head['Option1 Name']),
      norm(head['Option2 Name']),
      norm(head['Option3 Name']),
    ].filter(Boolean);

    const variants: ParsedVariant[] = [];
    for (const { row, n } of entries) {
      const option1 = norm(row['Option1 Value']);
      if (!option1) {
        if (norm(row['Image Src'])) imageOnlyRows++;
        continue;
      }

      const rawPrice = norm(row['Variant Price']);
      if (!rawPrice || Number(rawPrice) === 0) {
        warnings.push({
          handle,
          kind: 'zero-price',
          detail: `Row ${n}: "${option1}" has no price; imported as 0.`,
        });
      }

      variants.push({
        rowNumber: n,
        option1,
        option2: norm(row['Option2 Value']) || undefined,
        option3: norm(row['Option3 Value']) || undefined,
        regularPrice: rawPrice || '0',
        weight: norm(row['Variant Grams']) || undefined,
        taxable: isTrue(row['Variant Taxable']),
        requiresShipping: isTrue(row['Variant Requires Shipping']),
      });
    }

    if (!variants.length) {
      warnings.push({
        handle,
        kind: 'no-variants',
        detail: 'No row carries an Option1 Value; skipped.',
      });
      continue;
    }

    const rawTitle = norm(head.Title);
    const title = repairMojibake(rawTitle);
    if (title !== rawTitle) {
      warnings.push({
        handle,
        kind: 'mojibake-title',
        detail: `Repaired "${rawTitle}" → "${title}".`,
      });
    }

    const status = norm(head.Status).toLowerCase();
    products.push({
      handle,
      title,
      status:
        status === 'active' || status === 'archived' || status === 'draft'
          ? (status as ParsedProduct['status'])
          : 'draft',
      published: isTrue(head.Published),
      vendor: norm(head.Vendor) || undefined,
      optionNames,
      variants,
    });
  }

  detectOptionNameDrift(products, warnings);

  return { products, warnings, imageOnlyRows };
}

/**
 * Flags the same option spelled differently across products ("Size" vs
 * "Sizes", "Color" vs "Colour"). Harmless to the database — the unique
 * index on product_options is per product — but it leaves a catalogue
 * that filters and reports inconsistently, so it is worth surfacing
 * before the import rather than discovering it later.
 */
function detectOptionNameDrift(
  products: ParsedProduct[],
  warnings: ParseWarning[],
): void {
  const byCanonical = new Map<string, Set<string>>();

  for (const p of products) {
    for (const name of p.optionNames) {
      // Lowercase and drop a trailing plural so Size/Sizes/size collapse.
      const canonical = name.toLowerCase().replace(/s$/, '');
      if (!byCanonical.has(canonical)) byCanonical.set(canonical, new Set());
      byCanonical.get(canonical)!.add(name);
    }
  }

  for (const [, spellings] of byCanonical) {
    if (spellings.size < 2) continue;
    warnings.push({
      handle: '(catalogue-wide)',
      kind: 'option-name-drift',
      detail: `Option name appears as: ${[...spellings].join(', ')}.`,
    });
  }
}
