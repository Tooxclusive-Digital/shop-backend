import { BadRequestException } from '@nestjs/common';
import {
  assertOrderTotalsEditable,
  assertPointsUsable,
  STATUSES_KEPT_ON_FULL_PAYMENT,
  statusAfterDispatchCancelled,
} from '../order-status-rules';

describe('assertOrderTotalsEditable', () => {
  it.each(['paid', 'awaiting_dispatch'])('rejects a %s order', (status) => {
    expect(() => assertOrderTotalsEditable(status)).toThrow(
      BadRequestException,
    );
  });

  // Booking orders with only a deposit paid stay pending, so they can
  // still take add-ons on the day.
  it.each(['draft', 'pending_payment', 'pending_whatsapp', 'lay_buy'])(
    'allows a %s order',
    (status) => {
      expect(() => assertOrderTotalsEditable(status)).not.toThrow();
    },
  );
});

describe('assertPointsUsable', () => {
  // The money has been taken: points used now would buy nothing.
  it.each([
    'paid',
    'awaiting_dispatch',
    'fulfilled',
    'partially_refunded',
    'refunded',
    'cancelled',
  ])('rejects a %s order', (status) => {
    expect(() => assertPointsUsable(status)).toThrow(BadRequestException);
  });

  it.each(['draft', 'pending_payment', 'pending_whatsapp', 'lay_buy'])(
    'allows a %s order',
    (status) => {
      expect(() => assertPointsUsable(status)).not.toThrow();
    },
  );
});

describe('STATUSES_KEPT_ON_FULL_PAYMENT', () => {
  // A lay-buy order paid while the warehouse has it must keep its pending
  // dispatch reachable (cancel/confirm both expect awaiting_dispatch).
  it('keeps awaiting_dispatch and refunded orders as they are', () => {
    expect(STATUSES_KEPT_ON_FULL_PAYMENT).toEqual(
      expect.arrayContaining([
        'awaiting_dispatch',
        'fulfilled',
        'cancelled',
        'refunded',
        'partially_refunded',
      ]),
    );
  });

  it('moves orders that are still waiting for payment to paid', () => {
    for (const s of ['draft', 'pending_payment', 'lay_buy']) {
      expect(STATUSES_KEPT_ON_FULL_PAYMENT).not.toContain(s);
    }
  });
});

describe('statusAfterDispatchCancelled', () => {
  it('returns an unpaid lay-buy order to lay-buy', () => {
    expect(statusAfterDispatchCancelled('lay_buy', null)).toBe('lay_buy');
  });

  it('returns a lay-buy order paid while it waited to paid', () => {
    expect(statusAfterDispatchCancelled('lay_buy', new Date())).toBe('paid');
  });

  it('returns a paid order to paid, even without a paid date', () => {
    expect(statusAfterDispatchCancelled('paid', null)).toBe('paid');
  });

  it('falls back to paid when the request event is missing', () => {
    expect(statusAfterDispatchCancelled(undefined, null)).toBe('paid');
  });
});
