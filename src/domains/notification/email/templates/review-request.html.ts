import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface ReviewRequestTemplateData {
  storeName: string;
  customerName?: string | null;
  /** An order, or a booked appointment. */
  kind: 'order' | 'appointment';
  /** The order number, or the service booked. */
  reference: string;
  items: { name: string; imageUrl?: string | null }[];
  reviewUrl: string;
  brand?: EmailBrand;
}

export const reviewRequestSubject = (d: {
  storeName: string;
  kind: 'order' | 'appointment';
  reference: string;
}) =>
  d.kind === 'appointment'
    ? `How was your ${d.reference} with ${d.storeName}?`
    : `How was your order from ${d.storeName}?`;

/**
 * To the customer a few days after an order reached them, or a day after an
 * appointment. The link opens a page on the store's site where they rate
 * each item; those reviews show as "Verified buyer".
 */
export const reviewRequestHtml = (d: ReviewRequestTemplateData): string => {
  const name = d.customerName?.trim();
  const store = esc(d.storeName);
  const isBooking = d.kind === 'appointment';
  const many = d.items.length > 1;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'How did we do?',
    preheader: isBooking
      ? `Tell ${d.storeName} how your ${d.reference} went. It takes a minute.`
      : `Tell ${d.storeName} what you think of your order. It takes a minute.`,
    eyebrow: isBooking ? esc(d.reference) : `Order ${esc(d.reference)}`,
    headline: 'How did we do?',
    intro: isBooking
      ? `${name ? `Hi ${esc(name)}, thanks` : 'Thanks'} for visiting ${store}. How was your ${esc(d.reference)}? Your review helps other people choose.`
      : `${name ? `Hi ${esc(name)}, we` : 'We'} hope you’re enjoying your order from ${store}. How ${many ? 'are they' : 'is it'}? Your review helps other shoppers choose.`,
    blocks: [
      !isBooking &&
        d.items.length > 0 && {
          type: 'items',
          lines: d.items.map((i) => ({
            name: esc(i.name),
            imageUrl: i.imageUrl ?? null,
          })),
        },
      {
        type: 'button',
        label: 'Leave a review',
        href: d.reviewUrl,
      },
      {
        type: 'note',
        html: `Your review shows on ${store}’s site marked <strong>Verified buyer</strong>. The link works for 60 days.`,
      },
    ],
    footerNote: isBooking
      ? `You’re getting this because you booked with ${store}.`
      : `You’re getting this because you ordered from ${store}.`,
  });
};
