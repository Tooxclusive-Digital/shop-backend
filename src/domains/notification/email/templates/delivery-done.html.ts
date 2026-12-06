import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';
import { formatDateTime } from './format';

export interface DeliveryDoneTemplateData {
  orderNumber: string;
  storeName?: string;
  customerName?: string | null;
  deliveredAt: string;
  /** Who took it in, when it wasn't the customer with the code. */
  receiverName?: string | null;
  items?: {
    name: string;
    variant?: string | null;
    quantity: number;
    imageUrl?: string | null;
  }[];
  brand?: EmailBrand;
  orderUrl?: string | null;
}

export const deliveryDoneSubject = (d: {
  orderNumber: string;
  storeName?: string;
}) =>
  d.storeName
    ? `Your ${d.storeName} order has been delivered`
    : `Your order ${d.orderNumber} has been delivered`;

/** To the customer once the rider has handed the order over. */
export const deliveryDoneHtml = (d: DeliveryDoneTemplateData): string => {
  const name = d.customerName?.trim();
  const items = d.items ?? [];
  const store = d.storeName ?? 'the store';
  const when = formatDateTime(d.deliveredAt);

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Your order has been delivered',
    preheader: `Delivered ${when}.`,
    eyebrow: `Order ${d.orderNumber}`,
    headline: 'Your order has been delivered',
    intro: `${name ? `Hi ${esc(name)}, your` : 'Your'} order${d.storeName ? ` from ${esc(d.storeName)}` : ''} was delivered. We hope you enjoy it.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Delivered', value: esc(when) },
          d.receiverName && {
            label: 'Received by',
            value: esc(d.receiverName),
          },
        ],
      },
      items.length > 0 && {
        type: 'items',
        lines: items.map((i) => ({
          name: esc(i.name),
          detail: [i.variant ? esc(i.variant) : '', `× ${i.quantity}`]
            .filter(Boolean)
            .join(' &middot; '),
          imageUrl: i.imageUrl ?? null,
        })),
      },
      d.orderUrl && {
        type: 'button',
        label: 'View your order',
        href: d.orderUrl,
      },
      {
        type: 'note',
        html: 'Didn’t get it, or something’s wrong? Reply to this email and we’ll sort it out.',
      },
    ],
    footerNote: `You’re getting this because you ordered from ${esc(store)}.`,
  });
};
