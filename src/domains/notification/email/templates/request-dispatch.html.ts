import { PLATFORM_BRAND, esc, renderEmail } from '../layout';
import { formatAmount } from './format';

export interface RequestDispatchTemplateData {
  orderNumber: string;
  orderId: string;
  customerName: string | null;
  itemCount: number;
  total: string | null;
  currency: string | null;
  requestedBy: string | null;
  storeName?: string;
  shippingAddress?: {
    city?: string | null;
    state?: string | null;
    country?: string | null;
  } | null;
}

/** To the warehouse team when an order is ready to go out. */
export const requestDispatchHtml = (d: RequestDispatchTemplateData): string => {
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
    title: `Dispatch order ${d.orderNumber}`,
    preheader: `Order ${d.orderNumber} is ready to dispatch.`,
    eyebrow: d.storeName,
    headline: `Order ${d.orderNumber} is ready to dispatch`,
    intro: `${d.requestedBy ? esc(d.requestedBy) : 'Someone on the team'} asked for this order to be dispatched. Confirm it from the dashboard once it’s gone out.`,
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
        ],
      },
    ],
    footerNote: `You’re getting this because you handle dispatch for ${esc(d.storeName ?? 'your store')}.`,
  });
};
