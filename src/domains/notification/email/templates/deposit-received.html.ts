import { EmailBrand, esc, renderEmail, storeBrand, strong } from '../layout';
import { bookingTimes, contactLinks, money, reachUs } from './format';

export interface DepositReceivedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  timezone?: string | null;
  locale?: string | null;
  currency?: string | null;
  depositPercent?: number | null;
  depositMinor: number;
  totalMinor?: number | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
}

export const depositReceivedHtml = (d: DepositReceivedTemplateData): string => {
  const locale = d.locale || 'en-GB';
  const currency = d.currency || 'GBP';
  const { dateLine, startTime } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);

  const deposit = money(d.depositMinor, currency, locale);
  const hasBalance = !!d.totalMinor && d.totalMinor > d.depositMinor;
  const balance = hasBalance
    ? money((d.totalMinor as number) - d.depositMinor, currency, locale)
    : null;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Deposit received',
    preheader: `We've received your deposit for ${d.serviceName} on ${dateLine}.`,
    headline: 'Deposit received',
    intro: `Hi ${esc(d.guestName)}, we’ve received your deposit of ${strong(deposit)}${d.depositPercent ? ` (${d.depositPercent}%)` : ''}. ${
      balance
        ? `The remaining ${strong(balance)} is due on the day.`
        : 'Your booking is secured.'
    }`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Service', value: esc(d.serviceName) },
          { label: 'Date', value: esc(dateLine) },
          { label: 'Time', value: esc(startTime), strong: true },
          { label: 'Deposit paid', value: esc(deposit) },
          balance && { label: 'Due on the day', value: esc(balance) },
          d.reference && { label: 'Reference', value: esc(d.reference) },
        ],
      },
      { type: 'heading', text: 'Questions?' },
      { type: 'text', html: reachUs(contact, 'Reply to this email.') },
    ],
    footerNote: `You’re getting this because you booked with ${esc(d.storeName ?? 'this store')}.`,
  });
};
