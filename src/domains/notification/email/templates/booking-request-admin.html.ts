import { PLATFORM_BRAND, esc, mailto, renderEmail, tel } from '../layout';
import { money } from './format';

export interface BookingRequestAdminTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  guestEmail: string;
  guestPhone?: string | null;
  priceMinor: number | null;
  currency: string;
  addons?: { name: string; priceMinor: number; response?: string }[];
  customerNote?: string | null;
  storeName?: string;
  scheduleUrl?: string;
  timezone?: string | null;
  /** True when this booking is awaiting the merchant's accept/decline decision. */
  requiresApproval?: boolean;
}

const formatMoney = (amountMinor: number, currency: string) =>
  money(amountMinor, currency, 'en-GB');

/** To the store's team, so it's SalesCenta mail about their store. */
export const bookingRequestAdminHtml = (
  d: BookingRequestAdminTemplateData,
): string => {
  const when = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: d.timezone || undefined,
  }).format(new Date(d.startAt));
  const guest = esc(d.guestName);
  const service = esc(d.serviceName);

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: d.requiresApproval ? 'New booking request' : 'New booking',
    preheader: d.requiresApproval
      ? `${d.guestName} asked to book ${d.serviceName}. Accept or decline to let them know.`
      : `${d.guestName} booked ${d.serviceName}. It's confirmed, with nothing to approve.`,
    eyebrow: d.storeName,
    headline: d.requiresApproval ? 'New booking request' : 'New booking',
    intro: d.requiresApproval
      ? `${guest} asked to book ${service}. The slot is held for them: accept to confirm it and take payment, or decline to release it.`
      : `${guest} booked ${service}. The slot is confirmed and blocked out on your calendar, with nothing to approve.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Service', value: service },
          { label: 'Date and time', value: esc(when) },
          d.priceMinor && {
            label: 'Price',
            value: esc(formatMoney(d.priceMinor, d.currency)),
          },
          d.addons?.length && {
            label: 'Add-ons',
            value: d.addons
              .map(
                (a) =>
                  `${esc(a.name)} (${esc(formatMoney(a.priceMinor, d.currency))})${a.response ? `, ${esc(a.response)}` : ''}`,
              )
              .join('<br>'),
          },
          { label: 'Guest', value: guest },
          { label: 'Email', value: mailto(d.guestEmail) },
          d.guestPhone && { label: 'Phone', value: tel(d.guestPhone) },
        ],
      },
      d.customerNote && { type: 'heading', text: 'Their note' },
      d.customerNote && { type: 'quote', html: esc(d.customerNote) },
      d.scheduleUrl && {
        type: 'button',
        label: d.requiresApproval ? 'Review request' : 'View booking',
        href: d.scheduleUrl,
      },
      {
        type: 'note',
        html: d.requiresApproval
          ? 'The slot is only held for a while. The guest has been told you’ll confirm shortly, so accept or decline before the hold runs out.'
          : 'The guest has already been sent a confirmation. Arrange payment with them directly, and cancel or reschedule from your dashboard if you can’t make it.',
      },
    ],
    footerNote: `You’re getting this because you’re on the booking alerts for ${esc(d.storeName ?? 'your store')}.`,
  });
};
