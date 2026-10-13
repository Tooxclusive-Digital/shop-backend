import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';
import { bookingTimes, contactLinks } from './format';

export interface BookingCancelledTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  endAt?: string;
  timezone?: string | null;
  locale?: string | null;
  /** Shown to the guest so they understand why — omitted if none was given. */
  cancellationReason?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
}

// A cancellation is a status update, not an alarm, so nothing here is red.
export const bookingCancelledHtml = (
  d: BookingCancelledTemplateData,
): string => {
  const { dateLine, timeLine } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);
  const store = d.storeName ?? 'the store';

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Booking cancelled',
    preheader: `Your booking for ${d.serviceName} on ${dateLine} has been cancelled.`,
    headline: 'Your booking is cancelled',
    intro: `Hi ${esc(d.guestName)}, your appointment below has been cancelled.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Service', value: esc(d.serviceName) },
          { label: 'Date', value: esc(dateLine) },
          { label: 'Time', value: esc(timeLine) },
          d.reference && { label: 'Reference', value: esc(d.reference) },
        ],
      },
      d.cancellationReason && {
        type: 'callout',
        tone: 'neutral',
        title: 'Reason',
        html: esc(d.cancellationReason),
      },
      { type: 'heading', text: 'Want to rebook?' },
      {
        type: 'text',
        html: contact.length
          ? `Reach us at ${contact.join(' or ')} and we’ll find you a new time.`
          : 'Reply to this email and we’ll find you a new time.',
      },
    ],
    footerNote: `You’re getting this because you booked with ${esc(store)}.`,
  });
};
