import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface QuoteSentTemplateData {
  storeName: string;
  brand?: EmailBrand;
  quoteNumber: string;
  customerName: string;
  /** Already formatted with its currency, e.g. "₦2,400,000.00". */
  total: string;
  /** Formatted date the quote is valid until, when it has one. */
  validUntil?: string | null;
  /** The merchant's own note, typed when sending. Plain text. */
  message?: string | null;
  pdfUrl: string;
}

/** The quote itself, sent to the customer from the admin. */
export const quoteSentHtml = (d: QuoteSentTemplateData): string => {
  // The merchant's note keeps its line breaks, and nothing else it typed
  // becomes markup.
  const message = d.message?.trim() ? esc(d.message.trim()) : null;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: `Quote ${d.quoteNumber}`,
    preheader: `Your quote ${d.quoteNumber} from ${d.storeName}, for ${d.total}.`,
    eyebrow: `Quote ${d.quoteNumber}`,
    headline: 'Here’s your quote',
    intro: `Hi ${esc(d.customerName)}, here’s your quote from ${esc(d.storeName)}. The full quote is attached as a PDF.`,
    blocks: [
      message && { type: 'quote', html: message },
      {
        type: 'facts',
        rows: [
          { label: 'Quote', value: esc(d.quoteNumber) },
          { label: 'Total', value: esc(d.total), strong: true },
          d.validUntil && { label: 'Valid until', value: esc(d.validUntil) },
        ],
      },
      { type: 'button', label: 'View quote', href: d.pdfUrl },
      {
        type: 'note',
        html: `Questions about this quote? Reply to this email and ${esc(d.storeName)} will get back to you.`,
      },
    ],
    footerNote: `You’re getting this because ${esc(d.storeName)} sent you a quote.`,
  });
};
