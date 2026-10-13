import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SupportAccessDecidedTemplateData {
  /** The support operator who made the request. */
  name: string;
  merchantName: string;
  storeName: string;
  reason: string;
  approved: boolean;
  /** Only set when approved — when the 24-hour window closes. */
  expiresAt?: string;
}

/** To the SalesCenta support operator once the merchant decides. */
export const supportAccessDecidedHtml = (
  d: SupportAccessDecidedTemplateData,
): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: d.approved ? 'Access approved' : 'Request declined',
    preheader: `${d.merchantName} ${d.approved ? 'approved' : 'declined'} your request to work in ${d.storeName}.`,
    eyebrow: d.storeName,
    headline: d.approved
      ? `${d.merchantName} approved your request`
      : `${d.merchantName} declined your request`,
    intro: `Hi ${esc(d.name)}, this was your request for ${strong(d.storeName)}:`,
    blocks: [
      { type: 'quote', html: esc(d.reason) },
      {
        type: 'text',
        html: d.approved
          ? `You can work in their store until ${strong(d.expiresAt ?? 'the 24 hours are up')}. Everything you change is recorded against your name, and they can end it at any time.`
          : 'No access was granted. If you still need to help, contact them directly before asking again.',
      },
    ],
    footerNote: 'Sent to the SalesCenta support team.',
  });
