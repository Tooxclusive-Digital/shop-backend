import { creditNotePrefix } from '../credit-notes.service';

describe('creditNotePrefix', () => {
  it("follows the store's invoice prefix", () => {
    expect(creditNotePrefix('INV-', ['INV-'])).toBe('CN-');
    expect(creditNotePrefix('INV-LSA-', ['INV-', 'INV-LSA-'])).toBe('CN-LSA-');
  });

  it('adds a digit when the prefix is taken in the company', () => {
    expect(creditNotePrefix('INV-LAG-', ['CN-LAG-'])).toBe('CN-LAG2-');
    expect(creditNotePrefix('INV-', ['cn-', 'CN2-'])).toBe('CN3-');
  });

  it('starts at CN- for an invoice prefix of another shape', () => {
    expect(creditNotePrefix('BILL/', [])).toBe('CN-');
  });
});
