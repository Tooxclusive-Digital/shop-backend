import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';
import { bookingTimes, contactLinks, reachUs } from './format';

export interface BookingRequestReceivedTemplateData {
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
  brand?: EmailBrand;
  endAt?: string;
  timezone?: string | null;
  locale?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
}

// Nothing is confirmed yet: the store still has to accept the request, so
// there's deliberately no "you're booked" language anywhere.
export const bookingRequestReceivedHtml = (
  d: BookingRequestReceivedTemplateData,
): string => {
  const { dateLine, timeLine } = bookingTimes(d);
  const contact = contactLinks(d.contactEmail, d.contactPhone);
  const store = d.storeName ?? 'The store';

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Booking request received',
    preheader: `Your request for ${d.serviceName} on ${dateLine} has been sent. We'll confirm shortly.`,
    headline: 'We’ve got your request',
    intro: `Hi ${esc(d.guestName)}, thanks for your booking request. We’ll get back to you shortly to confirm the details below.`,
    blocks: [
      {
        type: 'facts',
        rows: [
          { label: 'Service', value: esc(d.serviceName) },
          { label: 'Requested date', value: esc(dateLine) },
          { label: 'Requested time', value: esc(timeLine) },
          d.reference && { label: 'Reference', value: esc(d.reference) },
        ],
      },
      { type: 'heading', text: 'What happens next' },
      {
        type: 'text',
        html: `${esc(store)} will check availability and confirm. You’ll get another email as soon as it’s accepted. Nothing is booked yet.`,
      },
      { type: 'heading', text: 'Questions?' },
      { type: 'text', html: reachUs(contact, 'Reply to this email.') },
    ],
    footerNote: `You’re getting this because you asked to book with ${esc(d.storeName ?? 'this store')}.`,
  });
};
