import {
  cleanInvoiceNotes,
  INVOICE_NOTES_MAX,
  invoiceNotes,
  noteForPdf,
  withInvoiceNotes,
} from '../invoice-notes';

describe('invoice notes', () => {
  it('trims a note and treats a blank one as none', () => {
    expect(cleanInvoiceNotes('  Deliver by Friday \r\n')).toBe(
      'Deliver by Friday',
    );
    expect(cleanInvoiceNotes('   ')).toBeNull();
    expect(cleanInvoiceNotes(null)).toBeNull();
    expect(cleanInvoiceNotes('x'.repeat(INVOICE_NOTES_MAX + 5))).toHaveLength(
      INVOICE_NOTES_MAX,
    );
  });

  it('keeps the rest of meta when the note is set or taken off', () => {
    const meta = { orderNumber: 'ORD-1' };
    const set = withInvoiceNotes(meta, 'Thanks');
    expect(set).toEqual({ orderNumber: 'ORD-1', notes: 'Thanks' });
    expect(invoiceNotes(set)).toBe('Thanks');
    expect(withInvoiceNotes(set, null)).toEqual({ orderNumber: 'ORD-1' });
    expect(withInvoiceNotes(null, null)).toEqual({});
  });

  it("prints the invoice's own note, else the store's", () => {
    expect(noteForPdf({ notes: 'Ours' }, '<p>Store</p>', 'Now')).toBe('Ours');
    expect(noteForPdf({ notes: '  ' }, '<p>Store</p>', 'Now')).toBe(
      '<p>Store</p>',
    );
    expect(noteForPdf({}, undefined, 'Now')).toBe('Now');
    expect(noteForPdf(null, undefined, undefined)).toBeUndefined();
  });
});
