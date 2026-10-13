import { EmailBrand, esc, renderEmail, storeBrand, strong } from '../layout';
import {
  bookingTimes,
  contactLinks,
  formatDeadline,
  money,
  zoneLabel,
} from './format';

export interface BookingTransferDueTemplateData {
  serviceName: string;
  startAt: string;
  endAt?: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  timezone?: string | null;
  locale?: string | null;
  amountMinor: number;
  currency: string;
  kind: 'deposit' | 'full';
  totalMinor: number;
  holdExpiresAt: string | null;
  reference: string;
  bankDetails: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber: string;
    sortCode?: string | null;
    instructions?: string | null;
  };
  contactEmail?: string | null;
  contactPhone?: string | null;
}

// The time is held, not booked: the booking is confirmed once the money
// lands, so there's no "you're booked" language here.
export const bookingTransferDueHtml = (
  d: BookingTransferDueTemplateData,
): string => {
  const locale = d.locale || 'en-GB';
  const { dateLine, timeLine } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);

  const amount = money(d.amountMinor, d.currency, locale);
  const balanceMinor = Math.max(d.totalMinor - d.amountMinor, 0);
  const deadline = d.holdExpiresAt ? formatDeadline(d.holdExpiresAt, d) : null;
  const store = d.storeName ?? 'We';
  const bank = d.bankDetails;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Your time is held',
    preheader: `Transfer ${amount}${deadline ? ` by ${deadline}` : ''} to confirm ${d.serviceName} on ${dateLine}.`,
    headline: 'Your time is held',
    intro: `Hi ${esc(d.guestName)}, transfer ${strong(amount)}${
      deadline ? ` by ${strong(deadline)}` : ''
    } to confirm your booking. It isn’t confirmed until the payment arrives.`,
    blocks: [
      {
        type: 'highlight',
        label: dateLine,
        value: timeLine,
        detail: [d.serviceName, zoneLabel(d.timezone)]
          .filter(Boolean)
          .join(' · '),
      },
      {
        type: 'heading',
        text:
          d.kind === 'deposit' ? 'Deposit to transfer' : 'Amount to transfer',
      },
      {
        type: 'facts',
        rows: [
          { label: 'Amount', value: esc(amount), strong: true },
          bank.bankName && { label: 'Bank', value: esc(bank.bankName) },
          bank.accountName && {
            label: 'Account name',
            value: esc(bank.accountName),
          },
          {
            label: 'Account number',
            value: esc(bank.accountNumber),
            strong: true,
          },
          bank.sortCode && { label: 'Sort code', value: esc(bank.sortCode) },
          { label: 'Payment reference', value: esc(d.reference), strong: true },
        ],
      },
      {
        type: 'note',
        html: `Use ${strong(d.reference)} as the payment reference so it can be matched to your booking.${
          bank.instructions ? ` ${esc(bank.instructions)}` : ''
        }${
          d.kind === 'deposit' && balanceMinor > 0
            ? ` The balance of ${esc(money(balanceMinor, d.currency, locale))} is paid on the day.`
            : ''
        }`,
      },
      { type: 'heading', text: 'What happens next' },
      {
        type: 'text',
        html: `${esc(store)} will confirm your booking once the payment arrives, and you’ll get an email when they do.${
          deadline
            ? ` If it hasn’t arrived by ${esc(deadline)}, the time is released for someone else.`
            : ''
        }`,
      },
      contact.length > 0 && {
        type: 'text',
        html: `Already paid? Send your receipt to ${contact.join(' or ')} so it can be confirmed sooner.`,
      },
    ],
    footerNote: `You’re getting this because you booked with ${esc(d.storeName ?? 'this store')}.`,
  });
};
