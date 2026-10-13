import {
  EmailBlock,
  EmailBrand,
  Maybe,
  esc,
  link,
  renderEmail,
  storeBrand,
} from '../layout';
import { bookingTimes, contactLinks, money, zoneLabel } from './format';

export interface BookingConfirmedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  /** Appointment end, so the guest can see how long to set aside. */
  endAt?: string;
  durationMinutes?: number | null;
  /** IANA zone the times should be rendered in, e.g. "Europe/London". */
  timezone?: string | null;
  locale?: string | null;
  /** Money, in minor units, snapshotted on the appointment. */
  priceMinor?: number | null;
  currency?: string | null;
  depositPercent?: number | null;
  depositMinor?: number | null;
  /**
   * Already paid towards the booking (paid online to book, or a deposit
   * the merchant recorded). Shown as paid, with any balance due on the
   * day, in place of the "deposit required" notice and bank details.
   */
  paidMinor?: number | null;
  addons?: { name: string; priceMinor: number; response?: string }[];
  /** Only present when bank transfer is enabled on the store. */
  bankDetails?: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber?: string | null;
    sortCode?: string | null;
    instructions?: string | null;
  } | null;
  /** Where the guest can read the booking terms in full. */
  termsUrl?: string | null;
  /** Shown so the guest knows how to reach a human to change/cancel. */
  contactEmail?: string | null;
  contactPhone?: string | null;
  /** Free-text note from the merchant, e.g. arrival instructions. */
  notes?: string | null;
  /** Human reference the guest can quote — short id is enough. */
  reference?: string | null;
}

export const bookingConfirmedHtml = (
  d: BookingConfirmedTemplateData,
): string => {
  const locale = d.locale || 'en-GB';
  const currency = d.currency || 'GBP';
  const fmt = (minor: number) => money(minor, currency, locale);
  const { dateLine, timeLine } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);

  const addons = d.addons ?? [];
  const addonsTotal = addons.reduce((sum, a) => sum + (a.priceMinor || 0), 0);
  const total = (d.priceMinor ?? 0) + addonsTotal;
  const paidMinor = d.paidMinor && d.paidMinor > 0 ? d.paidMinor : 0;
  const isPaid = paidMinor > 0;
  const balanceAfterPaidMinor = Math.max(total - paidMinor, 0);
  // Once something's paid there's no deposit left to ask for.
  const hasDeposit = !isPaid && !!d.depositMinor && d.depositMinor > 0;
  const balanceMinor = hasDeposit ? total - (d.depositMinor as number) : 0;
  const hasBankDetails = !!d.bankDetails?.accountNumber;

  const headline = hasDeposit ? 'Your slot is reserved' : 'You’re booked';

  const payment: Maybe<EmailBlock>[] = d.priceMinor
    ? [
        { type: 'heading', text: 'Payment' },
        {
          type: 'items',
          lines: [
            { name: esc(d.serviceName), amount: fmt(d.priceMinor) },
            ...addons.map((a) => ({
              name: esc(a.name),
              detail: a.response ? esc(a.response) : undefined,
              amount: fmt(a.priceMinor),
            })),
          ],
          total: { label: 'Total', amount: fmt(total) },
        },
        (isPaid || hasDeposit) && {
          type: 'facts',
          rows: isPaid
            ? [
                { label: 'Paid', value: esc(fmt(paidMinor)) },
                balanceAfterPaidMinor > 0 && {
                  label: 'Balance on the day',
                  value: esc(fmt(balanceAfterPaidMinor)),
                },
              ]
            : [
                {
                  label: `Deposit due${d.depositPercent ? ` (${d.depositPercent}%)` : ''}`,
                  value: esc(fmt(d.depositMinor as number)),
                  strong: true,
                },
                { label: 'Balance on the day', value: esc(fmt(balanceMinor)) },
              ],
        },
        isPaid
          ? {
              type: 'note',
              html:
                balanceAfterPaidMinor > 0
                  ? `Thanks for paying ${esc(fmt(paidMinor))} to book. The balance of ${esc(fmt(balanceAfterPaidMinor))} is paid on the day.`
                  : 'Paid in full. Nothing more to pay on the day.',
            }
          : hasDeposit
            ? {
                type: 'callout',
                tone: 'warning',
                title: `A deposit of ${fmt(d.depositMinor as number)} secures this booking`,
                html: `Nothing has been charged online yet. ${
                  hasBankDetails
                    ? 'Please pay to the bank details below.'
                    : 'We’ll be in touch to arrange payment.'
                } Your booking isn’t guaranteed until the deposit is paid.`,
              }
            : {
                type: 'note',
                html: 'Payment is arranged directly with us. Nothing has been charged online, and no deposit is needed to book.',
              },
      ]
    : [];

  // Only when bank transfer is on and an account number is actually set:
  // a store with the method switched on but no details yet shouldn't send
  // a half-empty block.
  const bank = d.bankDetails;
  const bankBlocks: Maybe<EmailBlock>[] =
    !isPaid && bank?.accountNumber
      ? [
          { type: 'heading', text: 'Bank transfer details' },
          {
            type: 'facts',
            rows: [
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
              bank.sortCode && {
                label: 'Sort code',
                value: esc(bank.sortCode),
              },
            ],
          },
          bank.instructions
            ? { type: 'note', html: esc(bank.instructions) }
            : false,
        ]
      : [];

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Booking confirmed',
    preheader: `${headline}: ${d.serviceName} on ${dateLine} at ${timeLine}.`,
    headline,
    intro: `Hi ${esc(d.guestName)}, your appointment is confirmed${
      hasDeposit
        ? '. A deposit is needed to secure it, see below'
        : ', with nothing more to do'
    }. We look forward to seeing you.`,
    blocks: [
      {
        type: 'highlight',
        label: dateLine,
        value: timeLine,
        detail: zoneLabel(d.timezone),
      },
      {
        type: 'facts',
        rows: [
          { label: 'Service', value: esc(d.serviceName) },
          d.durationMinutes && {
            label: 'Duration',
            value: `${d.durationMinutes} minutes`,
          },
          d.reference && { label: 'Reference', value: esc(d.reference) },
        ],
      },
      ...payment,
      ...bankBlocks,
      d.notes && { type: 'heading', text: 'Before you arrive' },
      d.notes && { type: 'text', html: esc(d.notes) },
      { type: 'heading', text: 'Need to change or cancel?' },
      {
        type: 'text',
        html: `Please let us know as early as you can so we can offer the time to someone else. ${
          contact.length
            ? `Reach us at ${contact.join(' or ')}.`
            : 'Reply to this email.'
        }`,
      },
      d.termsUrl && {
        type: 'note',
        html: `Cancellations and other conditions are set out in our ${link('booking terms', d.termsUrl)}.`,
      },
    ],
    footerNote: `You’re getting this because you booked with ${esc(d.storeName ?? 'this store')}.`,
  });
};
