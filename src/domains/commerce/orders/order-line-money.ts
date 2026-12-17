/**
 * An order line's unit price in minor units (kobo). Many lines have
 * unit_price_minor left at 0 or null (manual, quote-converted and
 * WhatsApp orders among them) while unit_price, in naira, is always set,
 * so a 0 falls back to the naira price. Without this a refund or return
 * on those lines came to nothing, and store credit was never issued.
 */
export function lineUnitMinor(line: {
  unitPriceMinor?: unknown;
  unitPrice?: unknown;
}): number {
  const minor = Number(line.unitPriceMinor ?? 0);
  if (minor > 0) return minor;
  const major = Number(line.unitPrice ?? 0);
  return Number.isFinite(major) && major > 0 ? Math.round(major * 100) : 0;
}

/** The line's total in minor units, with the same naira fallback. */
export function lineTotalMinorOf(line: {
  lineTotalMinor?: unknown;
  lineTotal?: unknown;
}): number {
  const minor = Number(line.lineTotalMinor ?? 0);
  if (minor > 0) return minor;
  const major = Number(line.lineTotal ?? 0);
  return Number.isFinite(major) && major > 0 ? Math.round(major * 100) : 0;
}
