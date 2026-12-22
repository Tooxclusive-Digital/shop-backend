import { BadRequestException } from '@nestjs/common';

/**
 * An order's items, discount and shipping are fixed once it is paid in full
 * or sent for dispatch. Changing them then would rewrite the invoice the
 * payment was recorded on (syncInvoiceAfterItems resets an issued or paid
 * invoice to a draft) while the order still says paid, or change what the
 * warehouse has been asked to pack. Lay-buy and pending orders, including a
 * booking with only its deposit paid, stay editable.
 */
export function assertOrderTotalsEditable(status: string) {
  if (status === 'paid') {
    throw new BadRequestException(
      'This order is paid, so its items, discount and shipping can no longer be changed. Cancel and refund it, or create a new order for anything extra.',
    );
  }
  if (status === 'awaiting_dispatch') {
    throw new BadRequestException(
      'This order has been sent for dispatch. Cancel the dispatch request before changing its items, discount or shipping.',
    );
  }
}

const FINISHED_ORDER_STATUSES = [
  'fulfilled',
  'dispatched',
  'completed',
  'refunded',
  'partially_refunded',
];

/**
 * The sale is over: the goods have gone. What it was for and where it went
 * are history, though who it was for can still be put right.
 */
export function isFinishedOrder(status: string) {
  return FINISHED_ORDER_STATUSES.includes(status);
}

/**
 * Loyalty points come off what is still to pay, so they can only be used
 * while something is: on a paid order the customer would spend their
 * points and get nothing for them.
 */
export function assertPointsUsable(status: string) {
  if (
    status === 'paid' ||
    status === 'awaiting_dispatch' ||
    status === 'cancelled' ||
    isFinishedOrder(status)
  ) {
    throw new BadRequestException(
      'Loyalty points can only be used before an order is paid.',
    );
  }
}

/**
 * Statuses a payment that settles an order's invoice leaves alone; every
 * other status becomes 'paid'. A lay-buy order paid while it waits for the
 * warehouse stays awaiting_dispatch, so its pending dispatch can still be
 * confirmed or cancelled.
 */
export const STATUSES_KEPT_ON_FULL_PAYMENT = [
  'awaiting_dispatch',
  'fulfilled',
  'dispatched',
  'completed',
  'cancelled',
  'refunded',
  'partially_refunded',
] as const;

/**
 * Where an order goes when its dispatch request is cancelled: back to the
 * status it was requested from. A lay-buy order paid in full while it
 * waited goes back to paid.
 */
export function statusAfterDispatchCancelled(
  requestedFrom: string | null | undefined,
  paidAt: Date | string | null | undefined,
): 'paid' | 'lay_buy' {
  return requestedFrom === 'lay_buy' && !paidAt ? 'lay_buy' : 'paid';
}
