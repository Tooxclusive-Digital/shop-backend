import { PLATFORM_BRAND, esc, renderEmail } from '../layout';
import { formatAmount, formatDateTime } from './format';

export interface ConfirmDispatchTemplateData {
  orderNumber: string;
  orderId: string;
  customerName: string | null;
  itemCount: number;
  total: string | null;
  currency: string | null;
  confirmedBy: string | null;
  dispatchedAt: string | null;
  storeName?: string;
  shippingAddress?: {
    city?: string | null;
    state?: string | null;
    country?: string | null;
  } | null;
}

/** To the store's team once the warehouse has dispatched an order. */
export const confirmDispatchHtml = (d: ConfirmDispatchTemplateData): string => {
  const shipTo = d.shippingAddress?.city
    ? [
        d.shippingAddress.city,
        d.shippingAddress.state,
        d.shippingAddress.country,
      ]
        .filter(Boolean)
        .join(', ')
    : null;

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: `Order ${d.orderNumber} dispatched`,
    preheader: `Order ${d.orderNumber} has been dispatched.`,
    eyebrow: d.storeName,
    headline: `Order ${d.orderNumber} is on its way`,
    intro: `The warehouse has confirmed and dispatched this order${d.confirmedBy ? `. Confirmed by ${esc(d.confirmedBy)}` : ''}.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Order', value: esc(d.orderNumber) },
          d.customerName && { label: 'Customer', value: esc(d.customerName) },
          { label: 'Items', value: String(d.itemCount) },
          d.total && {
            label: 'Order total',
            value: esc(formatAmount(d.total, d.currency)),
          },
          shipTo && { label: 'Ship to', value: esc(shipTo) },
          { label: 'Dispatched', value: esc(formatDateTime(d.dispatchedAt)) },
        ],
      },
    ],
    footerNote: `You’re getting this because you get dispatch alerts for ${esc(d.storeName ?? 'your store')}.`,
  });
};
