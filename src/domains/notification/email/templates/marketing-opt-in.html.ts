import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface MarketingOptInTemplateData {
  name: string;
  companyName: string;
  confirmLink: string;
  logoUrl?: string | null;
  brand?: EmailBrand;
}

export const marketingOptInHtml = (d: MarketingOptInTemplateData): string =>
  renderEmail({
    brand: d.brand ?? storeBrand(d.companyName, { logoUrl: d.logoUrl }),
    title: `Hear from ${d.companyName}?`,
    preheader: `Confirm you'd like emails from ${d.companyName}.`,
    headline: 'Would you like to hear from us?',
    intro: `Hi ${esc(d.name)}, we added your details after we were last in touch, and wanted to check first: would you like occasional emails from ${esc(d.companyName)}?`,
    blocks: [
      {
        type: 'button',
        label: 'Yes, keep me updated',
        href: d.confirmLink,
        showLink: true,
      },
      {
        type: 'note',
        html: 'If you don’t confirm, we won’t send you any marketing emails.',
      },
    ],
    footerNote:
      'You’re getting this because we have your contact details on file. It’s a one-off request, not a marketing email.',
  });
