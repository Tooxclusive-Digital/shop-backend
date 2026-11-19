/**
 * The units a variant's length, width and height can be in. Weight is
 * always kg: shipping weight bands are priced in it.
 */
export const DIMENSION_UNITS = ['cm', 'm', 'in', 'ft'] as const;

export type DimensionUnit = (typeof DIMENSION_UNITS)[number];

export const DEFAULT_DIMENSION_UNIT: DimensionUnit = 'cm';

export function isDimensionUnit(value: unknown): value is DimensionUnit {
  return (DIMENSION_UNITS as readonly unknown[]).includes(value);
}

type SizedVariant = {
  dimensionUnit: string | null;
  length: string | null;
  width: string | null;
  height: string | null;
  updatedAt?: Date | null;
};

/**
 * The unit a product's new variants start in: the one its sized variants
 * use (the latest edited first), else any variant's, else cm. A mattress
 * set to inches stays in inches as its sizes are added.
 */
export function productDimensionUnit(variants: SizedVariant[]): DimensionUnit {
  const sized = (v: SizedVariant) => !!(v.length || v.width || v.height);
  const latest = [...variants].sort(
    (a, b) =>
      Number(sized(b)) - Number(sized(a)) ||
      (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0),
  )[0];
  return isDimensionUnit(latest?.dimensionUnit)
    ? latest.dimensionUnit
    : DEFAULT_DIMENSION_UNIT;
}
