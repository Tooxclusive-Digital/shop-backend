/**
 * Parses the client's own catalogue export format (not Shopify's).
 *
 * One row starts a product: PRODUCT NAME, CATEGORY, SUBCATEGORY, SIZE,
 * COLOURS, REGULAR PRICE, SALE PRICE, WEIGHT (KG), and — in the BED file
 * only — up to four PRODUCT SPECIFICATIONS columns folded into the
 * description. Every row after it that has a blank PRODUCT NAME continues
 * that product:
 *   - a blank SIZE means "same size as the row above, new colour only";
 *   - a non-blank SIZE starts a new size block (its own price/weight),
 *     still under the same product, and resets the colour list for it.
 * A row with neither a name nor a size nor a colour is a spacer between
 * products and carries nothing.
 *
 * Variants are size × colour, but not a strict cartesian product — each
 * size block only pairs with the colours listed directly under it, which
 * is how the source file itself groups them (a "Small/Medium" block and a
 * "Large/Extra Large" block can have different colour counts). A product
 * with no colours at all still has one variant per size (colour omitted);
 * a product with neither size nor colour rows becomes a single-variant
 * simple product.
 */

export type ParsedClientVariant = {
  rowNumber: number;
  size?: string;
  colour?: string;
  /** Major units, as written in the file (comma-separated thousands). */
  regularPrice: string;
  salePrice?: string;
  weight?: string;
};

export type ParsedClientProduct = {
  /** Stable key for the plan/import pass — not present in the source file. */
  handle: string;
  name: string;
  category: string;
  subcategory?: string;
  description?: string;
  variants: ParsedClientVariant[];
};

export type ClientParseWarning = {
  handle: string;
  kind: 'zero-price' | 'no-category' | 'duplicate-name';
  detail: string;
};

export type ClientParseResult = {
  products: ParsedClientProduct[];
  warnings: ClientParseWarning[];
};

const norm = (v: unknown) => String(v ?? '').trim();

const numeric = (v: unknown) => {
  const s = norm(v).replace(/,/g, '');
  return s;
};

// Real abbreviations seen in the source files, kept as-is rather than
// folded to "Uk"/"Us"/"Xl" — a length-based heuristic (any short all-caps
// word) was tried first and wrongly caught real short words like "RED"
// and "ALL", so this is an explicit list instead.
const KNOWN_ABBREVIATIONS = new Set(['UK', 'US', 'XL']);

/**
 * Title-cases a name/size/colour value from the source file, which is
 * written in all caps or mixed case with no real convention. Left
 * untouched if it contains a digit — those are dimension/measurement
 * strings ("100 X 160CM", "60x40x12cm") where title-casing would mangle
 * unit suffixes rather than improve them.
 */
function titleCase(value: string): string {
  if (/[0-9]/.test(value)) return value;
  return value.replace(/[A-Za-z]+/g, (word) => {
    if (KNOWN_ABBREVIATIONS.has(word.toUpperCase())) return word.toUpperCase();
    return word[0].toUpperCase() + word.slice(1).toLowerCase();
  });
}

function toHandle(name: string, seen: Map<string, number>): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

export function parseClientCsv(rows: Record<string, any>[]): ClientParseResult {
  const warnings: ClientParseWarning[] = [];
  const products: ParsedClientProduct[] = [];
  const handleSeen = new Map<string, number>();

  let current: ParsedClientProduct | null = null;
  let currentSize: string | undefined;
  // Tracks whether the previous row was a spacer, so a same-named head row
  // right after one starts a fresh product instead of merging — the file
  // has genuine back-to-back duplicate entries (e.g. DREAMLINE TENCEL
  // BEDDING SET appears twice, separated by a spacer row), and only an
  // *unbroken* run of same-name head rows (GRANDEUR's one-row-per-pattern
  // case) is the continuation pattern worth folding together.
  let brokenByBlank = true;

  rows.forEach((row, i) => {
    const rowNumber = i + 1;
    const name = norm(row['PRODUCT NAME']);
    const category = norm(row['CATEGORY']);
    const subcategory = norm(row['SUBCATEGORY']);
    const size = norm(row['SIZE']);
    const colour = norm(row['COLOURS'] ?? row['COLOUR']);
    const regularPrice = numeric(row['REGULAR PRICE']);
    const salePrice = numeric(row['SALE PRICE'] ?? row['SALE PRICE ']);
    const weight = numeric(row['WEIGHT (KG)']);

    if (name) {
      // A head row with no CATEGORY at all (e.g. the trailing "PERSONAL
      // CARE" / "LAUNDRY" placeholder lines in the BATH file) marks a
      // category that has no products yet — nothing to import.
      if (!category) {
        brokenByBlank = true;
        return;
      }

      // Almost every multi-variant product leaves PRODUCT NAME blank on
      // its continuation rows, but a handful (GRANDEUR LUXURY BEDDING SET,
      // one row per colour/pattern) repeat the full name on every row
      // instead, with no spacer between them. Only that unbroken-run case
      // is folded into the product already open.
      if (
        !brokenByBlank &&
        current &&
        current.name === name &&
        current.category === category
      ) {
        currentSize = size || currentSize;
        current.variants.push({
          rowNumber,
          size: currentSize,
          colour: colour || undefined,
          regularPrice:
            regularPrice || current.variants[0]?.regularPrice || '0',
          salePrice: salePrice || undefined,
          weight: weight || current.variants[0]?.weight,
        });
        brokenByBlank = false;
        return;
      }

      current = {
        handle: toHandle(name, handleSeen),
        name,
        category,
        subcategory: subcategory || undefined,
        description: buildDescription(row),
        variants: [],
      };
      products.push(current);
      currentSize = size || undefined;
      brokenByBlank = false;

      if (regularPrice || colour || size) {
        if (!regularPrice) {
          warnings.push({
            handle: current.handle,
            kind: 'zero-price',
            detail: `Row ${rowNumber}: "${name}" has no price; imported as 0.`,
          });
        }
        current.variants.push({
          rowNumber,
          size: currentSize,
          colour: colour || undefined,
          regularPrice: regularPrice || '0',
          salePrice: salePrice || undefined,
          weight: weight || undefined,
        });
      }
      return;
    }

    // Continuation row (blank PRODUCT NAME).
    if (!current) return; // stray row before any product — ignore.

    if (!size && !colour && !regularPrice) {
      brokenByBlank = true; // pure spacer row — ends any same-name run.
      return;
    }

    brokenByBlank = false;
    if (size) currentSize = size;

    // A new size block (this row carries its own SIZE) is expected to
    // carry its own price too — a blank price there is a real gap in the
    // source file, not "same price as the block above", so it warns and
    // imports as 0 exactly like the head row's own zero-price case. A
    // colour-only row (no SIZE here) legitimately has no price cell of its
    // own — it inherits the size block's price silently.
    const isNewSizeBlock = Boolean(size);
    if (isNewSizeBlock && !regularPrice) {
      warnings.push({
        handle: current.handle,
        kind: 'zero-price',
        detail: `Row ${rowNumber}: "${current.name}" (${currentSize}) has no price; imported as 0.`,
      });
    }

    current.variants.push({
      rowNumber,
      size: currentSize,
      colour: colour || undefined,
      regularPrice: isNewSizeBlock
        ? regularPrice || '0'
        : regularPrice || (current.variants[0]?.regularPrice ?? '0'),
      salePrice: salePrice || undefined,
      weight: weight || current.variants[0]?.weight,
    });
  });

  // A product whose only "variant" came from the head row and never had a
  // real price is worth flagging once at the product level too, so a
  // reviewer sees it without reading every warning line.
  for (const p of products) {
    if (!p.variants.length) {
      warnings.push({
        handle: p.handle,
        kind: 'zero-price',
        detail: `"${p.name}" has no price rows at all; skipped.`,
      });
    }
  }

  // Title-cased for display as a final pass, not inline while grouping —
  // the grouping logic above (same-name-run merge, size-block matching,
  // warning text) all compares/quotes the raw values, and title-casing
  // earlier would just be redone identically on every read of the same
  // field for no benefit.
  const finished = products
    .filter((p) => p.variants.length > 0)
    .map((p) => ({
      ...p,
      name: titleCase(p.name),
      variants: p.variants.map((v) => ({
        ...v,
        size: v.size ? titleCase(v.size) : v.size,
        colour: v.colour ? titleCase(v.colour) : v.colour,
      })),
    }));

  return { products: finished, warnings };
}

/**
 * The BED file carries up to four extra columns of long-form copy after
 * WEIGHT (KG): PRODUCT SPECIFICATIONS (the only one with a real header),
 * then three more "marketing block" columns whose header cells are blank
 * in the source file.
 *
 * Those three blank-header columns are a lossy case for a CSV upload:
 * csv-parser keys every blank header as the same `''` property, so only
 * the last of the three survives parsing — the other two are gone before
 * this function ever sees the row. An XLSX upload does not have this
 * problem (ExcelJS gives each blank header its own `column_N` key), so
 * this reads both shapes but can only promise completeness for XLSX.
 */
function buildDescription(row: Record<string, any>): string | undefined {
  const candidates = [
    row['PRODUCT SPECIFICATIONS'],
    row[''], // CSV: last of the three blank-header columns only.
    row['column_10'],
    row['column_11'],
    row['column_12'],
    row['column_13'],
  ]
    .map((v) => norm(v))
    .filter(Boolean);

  // Dedupe in case the same value was picked up under more than one key.
  const unique = Array.from(new Set(candidates));
  return unique.length ? unique.join('\n\n') : undefined;
}
