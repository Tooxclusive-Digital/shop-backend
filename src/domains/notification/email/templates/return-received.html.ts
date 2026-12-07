import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface ReturnReceivedTemplateData {
  orderNumber: string;
  storeName?: string;
  /** The customer's first name, for the greeting. */
  customerName?: string | null;
  /** What's coming back. */
  items: { name: string; quantity: number; imageUrl?: string | null }[];
  reason?: string | null;
  brand?: EmailBrand;
  orderUrl?: string | null;
}

export const returnReceivedSubject = (d: {
  orderNumber: string;
  storeName?: string;
}) =>
  d.storeName
    ? `We’ve received your ${d.storeName} return`
    : `We’ve received your return for ${d.orderNumber}`;

/** To the customer when the store logs a return on their order. */
export const returnReceivedHtml = (d: ReturnReceivedTemplateData): string => {
  const name = d.customerName?.trim();
  const store = d.storeName ?? 'the store';
  const units = d.items.reduce((n, i) => n + i.quantity, 0);

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'We’ve received your return',
    preheader: `${units} item${units === 1 ? '' : 's'} from order ${d.orderNumber}. We’ll email you when it’s done.`,
    eyebrow: `Order ${d.orderNumber}`,
    headline: 'We’ve received your return',
    intro: `${name ? `Hi ${esc(name)}, we’ve` : 'We’ve'} logged the item${units === 1 ? '' : 's'} you’re returning. We’ll email you again once it’s done, with your refund, store credit or exchange.`,
    blocks: [
      {
        type: 'items',
        lines: d.items.map((i) => ({
          name: esc(i.name),
          detail: `× ${i.quantity}`,
          imageUrl: i.imageUrl ?? null,
        })),
      },
      d.reason?.trim() && {
        type: 'facts',
        rows: [{ label: 'Reason', value: esc(d.reason.trim()) }],
      },
      d.orderUrl && {
        type: 'button',
        label: 'View your order',
        href: d.orderUrl,
      },
      {
        type: 'note',
        html: 'Questions about your return? Reply to this email.',
      },
    ],
    footerNote: `You’re getting this because you ordered from ${esc(store)}.`,
  });
};
