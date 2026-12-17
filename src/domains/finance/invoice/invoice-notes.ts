/** The longest note an invoice keeps. */
export const INVOICE_NOTES_MAX = 2000;

/** A note as typed, trimmed; null when there's nothing left. */
export function cleanInvoiceNotes(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const notes = raw.replace(/\r\n?/g, '\n').trim();
  return notes ? notes.slice(0, INVOICE_NOTES_MAX) : null;
}

/** The invoice's own note, kept in invoices.meta.notes. */
export function invoiceNotes(meta: unknown): string | null {
  return cleanInvoiceNotes((meta as { notes?: unknown } | null)?.notes);
}

/** Its meta with the note set, or taken out when it's empty. */
export function withInvoiceNotes(meta: unknown, notes: string | null) {
  const next = { ...((meta as Record<string, unknown> | null) ?? {}) };
  if (notes) next.notes = notes;
  else delete next.notes;
  return next;
}

/**
 * What the PDF prints under Notes: the note typed on this invoice, else
 * the store's note from Settings › Invoice template (as frozen when the
 * invoice was issued, else as it is now).
 */
export function noteForPdf(
  meta: unknown,
  snapshotNote: unknown,
  brandingNote: unknown,
): unknown {
  return invoiceNotes(meta) ?? snapshotNote ?? brandingNote;
}
