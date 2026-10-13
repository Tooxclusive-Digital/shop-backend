import { PLATFORM_BRAND, esc, renderEmail } from '../layout';
import { formatAmount, formatDateTime } from './format';

export interface OrderPaidAdminTemplateData {
  orderId: string;
  reference: string;
  amount: number;
  currency: string;
  channel: string | null;
  paidAt: string | null;
  storeName?: string;
  orderUrl?: string;
}

/** To the store's team when an order is paid. */
export const orderPaidAdminHtml = (d: OrderPaidAdminTemplateData): string => {
  const amount = formatAmount(d.amount, d.currency);
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: `Payment received for ${d.reference}`,
    preheader: `${amount} was paid for order ${d.reference}.`,
    eyebrow: d.storeName,
    headline: `${amount} received`,
    intro: `Order ${esc(d.reference)} has been paid.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Order', value: esc(d.reference) },
          { label: 'Amount', value: esc(amount), strong: true },
          d.channel && { label: 'Paid by', value: esc(d.channel) },
          { label: 'Paid on', value: esc(formatDateTime(d.paidAt)) },
        ],
      },
      d.orderUrl && { type: 'button', label: 'View order', href: d.orderUrl },
    ],
    footerNote: `You’re getting this because you get order alerts for ${esc(d.storeName ?? 'your store')}.`,
  });
};
