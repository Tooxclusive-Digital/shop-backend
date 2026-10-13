import { PLATFORM_BRAND, esc, mailto, renderEmail } from '../layout';
import { formatDateTime } from './format';

export interface NewSignupAdminTemplateData {
  companyId: string;
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  signedUpAt: string;
}

/** To the SalesCenta team when a new company signs up. */
export const newSignupAdminHtml = (d: NewSignupAdminTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: `New signup: ${d.companyName}`,
    preheader: `${d.companyName} just signed up for SalesCenta.`,
    eyebrow: 'New signup',
    headline: `${d.companyName} just signed up`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Company', value: esc(d.companyName) },
          { label: 'Owner', value: esc(d.ownerName) },
          { label: 'Email', value: mailto(d.ownerEmail) },
          { label: 'Signed up', value: esc(formatDateTime(d.signedUpAt)) },
          { label: 'Company ID', value: esc(d.companyId) },
        ],
      },
    ],
    footerNote: 'Sent to the SalesCenta team for every new signup.',
  });
