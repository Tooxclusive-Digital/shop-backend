import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface StoreMessageTemplateData {
  storeName: string;
  subject: string;
  /** The message as written, one paragraph a line. */
  message: string;
  button?: { label: string; href: string } | null;
  /** Why they're getting it: "You asked for a quote". */
  because: string;
  brand?: EmailBrand;
}

/**
 * A short message from a store to one customer: a word about their quote,
 * an invoice that's late, a thank-you. Written to read as the store
 * writing to them, so it's the message and little else.
 */
export const storeMessageHtml = (d: StoreMessageTemplateData): string => {
  const lines = d.message
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: d.subject,
    preheader: lines[0] ?? d.subject,
    headline: esc(d.subject),
    blocks: [
      ...lines.map((l) => ({ type: 'text' as const, html: esc(l) })),
      !!d.button && {
        type: 'button',
        label: d.button.label,
        href: d.button.href,
      },
      {
        type: 'text',
        html: `Thank you,<br>${esc(d.storeName)}`,
      },
    ],
    footerNote: `You’re getting this because ${esc(d.because)}.`,
  });
};
