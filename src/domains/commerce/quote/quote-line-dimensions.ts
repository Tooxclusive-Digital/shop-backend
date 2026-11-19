import { inArray } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { productVariants } from 'src/infrastructure/drizzle/schema';
import {
  DEFAULT_DIMENSION_UNIT,
  isDimensionUnit,
} from 'src/domains/catalog/dimension-units';

type Measure = string | number | null | undefined;

/** "200.00" reads 200 and "30.50" reads 30.5; empty or 0 isn't a size. */
function measure(value: Measure): string | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(n) : null;
}

/**
 * A variant's size as its quote line prints it, under the product and
 * variant name: "L 200 × W 180 × H 30 cm", in the variant's own unit
 * ("L 75 × W 72 in"). Only the sides it has, so a rug reads
 * "L 10 × W 8 ft"; with none there's no line.
 */
export function dimensionsLabel(v: {
  length: Measure;
  width: Measure;
  height: Measure;
  dimensionUnit?: string | null;
}): string | null {
  const sides = (
    [
      ['L', measure(v.length)],
      ['W', measure(v.width)],
      ['H', measure(v.height)],
    ] as const
  )
    .filter(([, n]) => n !== null)
    .map(([side, n]) => `${side} ${n}`);
  const unit = isDimensionUnit(v.dimensionUnit)
    ? v.dimensionUnit
    : DEFAULT_DIMENSION_UNIT;
  return sides.length ? `${sides.join(' × ')} ${unit}` : null;
}

/**
 * Quote lines with their variant's dimensions (null for a custom line, or
 * a variant without any). Read from the variant each time, not kept on the
 * line, so a corrected size shows on the quote; a variant edit clears the
 * cached quote.
 */
export async function withDimensions<T extends { variantId: string | null }>(
  database: db,
  items: T[],
): Promise<(T & { dimensions: string | null })[]> {
  const ids = [
    ...new Set(
      items.map((i) => i.variantId).filter((id): id is string => !!id),
    ),
  ];
  const rows = ids.length
    ? await database
        .select({
          id: productVariants.id,
          length: productVariants.length,
          width: productVariants.width,
          height: productVariants.height,
          dimensionUnit: productVariants.dimensionUnit,
        })
        .from(productVariants)
        .where(inArray(productVariants.id, ids))
        .execute()
    : [];
  const byId = new Map(rows.map((r) => [r.id, dimensionsLabel(r)]));
  return items.map((i) => ({
    ...i,
    dimensions: (i.variantId && byId.get(i.variantId)) || null,
  }));
}
