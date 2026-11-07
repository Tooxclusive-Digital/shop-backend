/**
 * Turning stored enum values into something a person reads.
 *
 * Done on the backend rather than in the UI so the export file and the
 * screen always agree — a CSV column reading "partially_paid" is the raw
 * enum leaking into a document a merchant forwards to their accountant.
 */

/** Labels that title-casing alone would get wrong. */
const SPECIAL: Record<string, string> = {
  bank_transfer: 'Bank Transfer',
  card_manual: 'Card',
  pos: 'POS',
  ar: 'AR',
  vat: 'VAT',
  sku: 'SKU',
};

/**
 * "partially_paid" -> "Partially Paid", "pos" -> "POS".
 *
 * Falls back to title-casing rather than a fixed map so a value added to
 * an enum later still reads correctly instead of showing raw, and an
 * unrecognised value is never swallowed.
 */
export function humanLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const key = value.toLowerCase();
  if (SPECIAL[key]) return SPECIAL[key];

  return key
    .split(/[_\s-]+/)
    .map(
      (word) => SPECIAL[word] ?? word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(' ');
}

/** Where a dispatched order went: the shipping city and state, Pickup or In store. */
export function dispatchDestination(
  delivery: string | null,
  city: string | null,
  state: string | null,
): string {
  if (delivery === 'pickup') return 'Pickup';
  if (delivery === 'in_store') return 'In store';
  return [city, state].filter((p) => p?.trim()).join(', ') || '—';
}
