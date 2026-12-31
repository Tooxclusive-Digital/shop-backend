import { asc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { products, productVariants } from 'src/infrastructure/drizzle/schema';

/** Shorter than this is a size or a count ("8", "500"), not a barcode. */
const MIN_BARCODE_WORD = 4;

/**
 * A scanned or typed word against a variant's barcode, read from its first
 * character. Our barcodes are 8-digit numbers, so matching anywhere inside
 * them would bring up unrelated products for "8" or "500".
 */
export function barcodeStartsWith(word: string): SQL | undefined {
  return word.length >= MIN_BARCODE_WORD
    ? ilike(productVariants.barcode, `${word}%`)
    : undefined;
}

/**
 * What staff type or scan to find a product in a list of products: part of
 * its name, or the start of a variant's SKU or barcode. Not part of a SKU:
 * those carry option names (…-KING-…), so "king" would find every product
 * that comes in King.
 */
export function staffProductSearch(search: string): SQL {
  const term = search.trim();
  const byCode =
    term.length >= MIN_BARCODE_WORD
      ? sql`EXISTS (
          SELECT 1 FROM ${productVariants}
          WHERE ${productVariants.productId} = ${products.id}
            AND ${productVariants.deletedAt} IS NULL
            AND (${ilike(productVariants.sku, `${term}%`)}
              OR ${ilike(productVariants.barcode, `${term}%`)})
        )`
      : undefined;

  return or(ilike(products.name, `%${term}%`), byCode)!;
}

/** The variant a scanned label means: its barcode or its SKU, exactly. */
export function scannedVariant(code: string): SQL {
  return sql`${isNull(productVariants.deletedAt)} AND ${or(
    eq(productVariants.barcode, code),
    eq(productVariants.sku, code),
  )}`;
}

/** Where two variants match one scan, the one whose barcode it is wins. */
export function barcodeBeforeSku(code: string): SQL {
  return asc(
    sql`CASE WHEN ${eq(productVariants.barcode, code)} THEN 0 ELSE 1 END`,
  );
}
