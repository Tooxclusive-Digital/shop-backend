import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';
import { formatAmount, formatDateTime } from './format';
import { customerPaymentMethodLabel } from 'src/domains/finance/payment/payment-method-label';

export interface OrderPaymentConfirmedTemplateData {
  orderNumber: string;
  amount: number;
  currency: string;
  method:
    | 'bank_transfer'
    | 'gateway'
    | 'cash'
    | 'card_manual'
    | 'other'
    | 'store_credit'
    | 'exchange_credit';
  paidAt: string | null;
  storeName?: string;
  /** The customer's first name, for the greeting; none without it. */
  customerName?: string | null;
  /** The customer already has the goods, as at a till, so there's nothing
   * still to get ready. */
  handedOver?: boolean;
  brand?: EmailBrand;
  /** The order on the store's own site; no button without one. */
  orderUrl?: string | null;
  /** When set, a "Download receipt" link is shown alongside the order
   * link — the PDF is also attached directly to this email. */
  receiptPdfUrl?: string | null;
  /** A delivery order's tracking number, shown 7KQ4-M9XP. */
  trackingCode?: string | null;
  /** The store's Track page for it; the number links there. */
  trackUrl?: string | null;
  /** What was bought, in major units. Shown as a receipt when present. */
  items?: {
    name: string;
    variant?: string | null;
    quantity: number;
    total: number | string;
  }[];
  shipping?: number | string | null;
  discount?: number | string | null;
  orderTotal?: number | string | null;
}

/** The email's subject: a thank-you to the customer, by name when we have it. */
export const orderPaymentConfirmedSubject = (d: {
  customerName?: string | null;
  storeName?: string;
}) => {
  const name = d.customerName?.trim();
  if (name) return `Thank you for your order, ${name}`;
  return d.storeName
    ? `Thank you for your order from ${d.storeName}`
    : 'Thank you for your order';
};

export const orderPaymentConfirmedHtml = (
  d: OrderPaymentConfirmedTemplateData,
): string => {
  const paid = formatAmount(d.amount, d.currency);
  const money = (v: number | string | null | undefined) =>
    formatAmount(v, d.currency);
  const items = d.items ?? [];
  const store = d.storeName ?? 'the store';
  const name = d.customerName?.trim();
  const intro = d.handedOver
    ? `${name ? `Hi ${esc(name)}, thank you` : 'Thank you'} for your order${d.storeName ? ` from ${esc(d.storeName)}` : ''}. We hope you enjoy it.`
    : `${name ? `Hi ${esc(name)}, thanks` : 'Thanks'} for your order. We’ve received your payment and we’re getting it ready.`;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Thank you for your order',
    preheader: d.handedOver
      ? `Thank you for your order from ${store}.`
      : `We've received ${paid} for order ${d.orderNumber}.`,
    eyebrow: `Order ${d.orderNumber}`,
    headline: 'Thank you for your order',
    intro,
    blocks: [
      items.length > 0 && {
        type: 'items',
        lines: items.map((i) => ({
          name: esc(i.name),
          detail: [i.variant ? esc(i.variant) : '', `× ${i.quantity}`]
            .filter(Boolean)
            .join(' &middot; '),
          amount: money(i.total),
        })),
        summary: [
          Number(d.discount) > 0 && {
            label: 'Discount',
            amount: `−${money(d.discount)}`,
          },
          d.shipping != null &&
            d.shipping !== '' && {
              label: 'Delivery',
              amount: Number(d.shipping) > 0 ? money(d.shipping) : 'Free',
            },
        ],
        total: { label: 'Total', amount: money(d.orderTotal ?? d.amount) },
      },
      {
        type: 'facts',
        rows: [
          { label: 'Amount paid', value: esc(paid), strong: true },
          {
            label: 'Paid by',
            value: esc(customerPaymentMethodLabel(d.method)),
          },
          { label: 'Paid on', value: esc(formatDateTime(d.paidAt)) },
          d.trackingCode && {
            label: 'Tracking number',
            value: d.trackUrl
              ? `<a href="${esc(d.trackUrl)}" target="_blank" style="color:inherit;text-decoration:underline">${esc(d.trackingCode)}</a>`
              : esc(d.trackingCode),
          },
        ],
      },
      d.orderUrl && {
        type: 'button',
        label: 'View your order',
        href: d.orderUrl,
      },
      {
        type: 'note',
        html: d.receiptPdfUrl
          ? `Your receipt is attached as a PDF. You can also <a href="${esc(d.receiptPdfUrl)}" target="_blank" style="color:inherit;text-decoration:underline">download it here</a>.`
          : 'Questions about your order? Reply to this email.',
      },
      d.receiptPdfUrl && {
        type: 'note',
        html: 'Questions about your order? Reply to this email.',
      },
    ],
    footerNote: `You’re getting this because you ordered from ${esc(store)}.`,
  });
};
