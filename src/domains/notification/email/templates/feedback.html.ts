import { PLATFORM_BRAND, esc, renderEmail } from '../layout';
import { formatDateTime } from './format';

export interface FeedbackTemplateData {
  category: string;
  message: string;
  platform: string;
  companyId: string;
  submittedAt: string;
  companyName: string;
}

/** To the SalesCenta team when a merchant sends feedback from the app. */
export const feedbackHtml = (d: FeedbackTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: `Feedback from ${d.companyName}`,
    preheader: `${d.category} feedback from ${d.companyName}, sent from ${d.platform}.`,
    eyebrow: 'Feedback',
    headline: `Feedback from ${d.companyName}`,
    blocks: [
      { type: 'quote', html: esc(d.message) },
      {
        type: 'facts',
        rows: [
          { label: 'Category', value: esc(d.category) },
          { label: 'Sent from', value: esc(d.platform) },
          { label: 'Company', value: esc(d.companyName) },
          { label: 'Company ID', value: esc(d.companyId) },
          { label: 'Sent', value: esc(formatDateTime(d.submittedAt)) },
        ],
      },
    ],
    footerNote: 'Sent to the SalesCenta team from the in-app feedback form.',
  });
