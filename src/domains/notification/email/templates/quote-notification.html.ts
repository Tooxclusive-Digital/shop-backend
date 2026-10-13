import { PLATFORM_BRAND, esc, mailto, renderEmail, tel } from '../layout';

export interface QuoteNotificationItem {
  name: string;
  quantity: number;
  variantLabel?: string | null;
}

export interface QuoteNotificationTemplateData {
  storeName?: string | null;
  createdAt?: string | null;
  customerName?: string | null;
  customerEmail: string;
  phone?: string | null;
  company?: string | null;
  customerNote?: string | null;
  quoteId: string;
  adminUrl?: string | null;
  items: QuoteNotificationItem[];
}

/** To the store's team when a customer asks for a quote. */
export const quoteNotificationHtml = (
  d: QuoteNotificationTemplateData,
): string => {
  const from = d.customerName || d.customerEmail;
  const count = d.items.length;
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: 'New quote request',
    preheader: `${from} asked for a quote on ${count} ${count === 1 ? 'item' : 'items'}.`,
    eyebrow: d.storeName ?? undefined,
    headline: 'New quote request',
    intro: `${esc(from)} asked for a quote on ${count} ${count === 1 ? 'item' : 'items'}.`,
    blocks: [
      count > 0 && {
        type: 'items',
        lines: d.items.map((i) => ({
          name: esc(i.name),
          detail: i.variantLabel ? esc(i.variantLabel) : undefined,
          amount: `× ${i.quantity}`,
        })),
      },
      d.customerNote && { type: 'heading', text: 'Their note' },
      d.customerNote && { type: 'quote', html: esc(d.customerNote) },
      { type: 'heading', text: 'Customer' },
      {
        type: 'facts',
        rows: [
          d.customerName && { label: 'Name', value: esc(d.customerName) },
          { label: 'Email', value: mailto(d.customerEmail) },
          d.phone && { label: 'Phone', value: tel(d.phone) },
          d.company && { label: 'Company', value: esc(d.company) },
          d.createdAt && { label: 'Requested', value: esc(d.createdAt) },
        ],
      },
      d.adminUrl && {
        type: 'button',
        label: 'Reply with a quote',
        href: d.adminUrl,
      },
      {
        type: 'note',
        html: 'You can also reply to this email to contact the customer.',
      },
    ],
    footerNote: `You’re getting this because you get quote requests for ${esc(d.storeName ?? 'your store')}.`,
  });
};
