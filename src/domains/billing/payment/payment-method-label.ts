import { humanLabel } from 'src/domains/reports/report-labels';

/**
 * What a person reads for a payment method. Stored values such as
 * bank_transfer and pos stay out of anything staff or customers see.
 */
const LABELS: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  pos: 'POS machine',
  gateway: 'Gateway',
  manual: 'Manual',
  card_manual: 'Card',
  other: 'Other',
  store_credit: 'Store credit',
  exchange_credit: 'Exchange credit',
};

/** A customer paid by card, whichever way the store took it. */
const CUSTOMER_LABELS: Record<string, string> = {
  ...LABELS,
  pos: 'Card',
  gateway: 'Card',
  manual: 'Card',
  other: 'Payment',
};

export function paymentMethodLabel(method: string) {
  return LABELS[method] ?? humanLabel(method);
}

/** For the middle of a sentence: "via bank transfer", "via POS machine". */
export function paymentMethodInSentence(method: string) {
  const label = paymentMethodLabel(method);
  return label.startsWith('POS') ? label : label.toLowerCase();
}

/** For receipts and customer emails, which must agree with each other. */
export function customerPaymentMethodLabel(method: string) {
  return CUSTOMER_LABELS[method] ?? humanLabel(method);
}
