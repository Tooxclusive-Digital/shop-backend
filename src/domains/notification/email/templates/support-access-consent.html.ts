import { PLATFORM_BRAND, esc, renderEmail, strong } from '../layout';

export interface SupportAccessConsentTemplateData {
  name: string;
  /** What support said they would do — shown verbatim, so the merchant
   *  approves a specific job rather than a blank cheque. */
  reason: string;
  /** Shows the request and carries the actual Approve/Decline buttons —
   *  the decision is made there, not by opening this link. */
  reviewUrl: string;
}

export const supportAccessConsentHtml = (
  d: SupportAccessConsentTemplateData,
): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: 'Can we access your store?',
    preheader:
      'SalesCenta support is asking for permission to work in your store. Nothing happens unless you approve.',
    headline: 'Can we access your store?',
    intro: `Hi ${esc(d.name)}, someone from the SalesCenta team would like permission to work in your store to help you out. Here’s what they said they’d do:`,
    blocks: [
      { type: 'quote', html: esc(d.reason) },
      {
        type: 'text',
        html: `Nothing happens unless you approve. If you do, they’ll have access for ${strong('24 hours')}, and everything they change is recorded. You can end it at any time from your settings.`,
      },
      { type: 'button', label: 'Review the request', href: d.reviewUrl },
      {
        type: 'note',
        html: 'The request expires in 7 days. If you weren’t expecting it, you can ignore this email or reply and tell us.',
      },
    ],
    footerNote: 'You’re getting this because you own a SalesCenta store.',
  });
