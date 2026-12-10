import { creditFor } from '../order-edits.service';

/**
 * When an edit takes an order below what was paid, the difference goes on
 * the customer's store credit, never back as money (Tyler, 2026-12-10).
 * The entry says what changed.
 */
describe('creditFor', () => {
  it('names an item dropped from a paid order', () => {
    expect(creditFor(undefined, true)).toEqual({
      kind: 'dropped_item',
      note: 'Items removed from a paid order',
    });
  });

  it('names a discount given after payment', () => {
    expect(creditFor('discount', true)).toEqual({
      kind: 'order_reduced',
      note: 'Discount given after payment',
    });
  });

  it('names shipping lowered after payment', () => {
    expect(creditFor('shipping', true)).toEqual({
      kind: 'order_reduced',
      note: 'Shipping lowered after payment',
    });
  });

  it('keeps the part-paid wording for items on an unpaid order', () => {
    expect(creditFor('items', false)).toEqual({
      kind: 'order_reduced',
      note: 'Order reduced below what was paid',
    });
  });
});
