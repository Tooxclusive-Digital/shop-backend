import { EmailBrand, esc, link, renderEmail, storeBrand } from '../layout';
import { bookingTimes, contactLinks, zoneLabel } from './format';

export interface BookingReminderTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  endAt?: string;
  durationMinutes?: number | null;
  /** IANA zone the times should be rendered in, e.g. "Africa/Lagos". */
  timezone?: string | null;
  locale?: string | null;
  /** The venue's name and address, when the service happens at one. */
  location?: string | null;
  /** The venue's own directions, e.g. "Gate 2, second floor". */
  directions?: string | null;
  /** Where the guest can read the booking terms in full. */
  termsUrl?: string | null;
  /** How to reach a person to change or cancel. */
  contactEmail?: string | null;
  contactPhone?: string | null;
  /** The same short reference the confirmation gave. */
  reference?: string | null;
}

/** Sent about a day before a confirmed appointment. */
export const bookingReminderHtml = (d: BookingReminderTemplateData): string => {
  const { dateLine, timeLine } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);
  const store = d.storeName ?? 'us';

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Booking reminder',
    preheader: `A reminder of your ${d.serviceName} on ${dateLine} at ${timeLine}.`,
    headline: 'See you soon',
    intro: `Hi ${esc(d.guestName)}, this is a reminder of your appointment with ${esc(store)}.`,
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
          d.location && { label: 'Where', value: esc(d.location) },
          d.reference && { label: 'Reference', value: esc(d.reference) },
        ],
      },
      d.directions && { type: 'heading', text: 'Finding us' },
      d.directions && { type: 'text', html: esc(d.directions) },
      { type: 'heading', text: 'Need to change or cancel?' },
      {
        type: 'text',
        html: `Please let us know as soon as you can so we can offer the time to someone else. ${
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
    footerNote: `You’re getting this because you have a booking with ${esc(d.storeName ?? 'this store')}.`,
  });
};
