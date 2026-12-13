import { EmailBrand, esc, renderEmail, storeBrand } from '../layout';

export interface DeliveryOutTemplateData {
  orderNumber: string;
  storeName?: string;
  /** The customer's first name, for the greeting. */
  customerName?: string | null;
  /** The rider's first name, so the customer knows who to expect. */
  riderName?: string | null;
  /** The 4-digit code the customer gives the rider. None when the store
   * confirms deliveries without one: the email is just the news. */
  code?: string | null;
  /** One line of the address, e.g. "12 Admiralty Way, Lekki". */
  address?: string | null;
  items?: {
    name: string;
    variant?: string | null;
    quantity: number;
    imageUrl?: string | null;
  }[];
  brand?: EmailBrand;
  orderUrl?: string | null;
  /** The shopper's tracking number, shown 7KQ4-M9XP. */
  trackingCode?: string | null;
  /** The store's Track page for this number; the button opens it. */
  trackUrl?: string | null;
  /** A courier instead of the store's rider: no code, their number if any. */
  courier?: { name: string; ref?: string | null } | null;
}

export const deliveryOutSubject = (d: {
  orderNumber: string;
  storeName?: string;
}) =>
  d.storeName
    ? `Your ${d.storeName} order is on its way`
    : `Your order ${d.orderNumber} is on its way`;

/**
 * To the customer when a rider takes the order out. For stores that use
 * codes it carries the code that proves the handover: staff never see
 * it, so it's only here.
 */
export const deliveryOutHtml = (d: DeliveryOutTemplateData): string => {
  const name = d.customerName?.trim();
  const courier = d.courier?.name?.trim() ? d.courier : null;
  const rider = courier ? null : d.riderName?.trim();
  const carrier = courier?.name.trim() ?? rider;
  const items = d.items ?? [];
  const store = d.storeName ?? 'the store';
  const code = d.code?.trim() || null;
  const left = `${name ? `Hi ${esc(name)}, your` : 'Your'} order has left${d.storeName ? ` ${esc(d.storeName)}` : ''}${carrier ? ` with ${esc(carrier)}` : ''}.`;
  const tracking = d.trackingCode?.trim() || null;

  return renderEmail({
    brand: d.brand ?? storeBrand(d.storeName),
    title: 'Your order is on its way',
    preheader: code
      ? `Your delivery code is ${code}. Give it to the rider when your order arrives.`
      : `Your order is on its way${carrier ? ` with ${carrier}` : ''}.`,
    eyebrow: `Order ${d.orderNumber}`,
    headline: 'Your order is on its way',
    intro: code
      ? `${left} When it arrives, give ${rider ? esc(rider) : 'the rider'} this code.`
      : courier
        ? `${left} Follow it with your tracking number below.`
        : `${left} We’ll let you know when it’s been delivered.`,
    blocks: [
      code && { type: 'code', value: code },
      code && {
        type: 'note',
        html: 'Only share the code once you have your order in hand. Nobody from the store will ask you for it.',
      },
      (d.address || rider || courier || tracking) && {
        type: 'facts',
        rows: [
          tracking && { label: 'Tracking number', value: esc(tracking) },
          rider && { label: 'Rider', value: esc(rider) },
          courier && { label: 'Courier', value: esc(courier.name) },
          courier?.ref && {
            label: `${esc(courier.name)} number`,
            value: esc(courier.ref),
          },
          d.address && { label: 'Delivering to', value: esc(d.address) },
        ],
      },
      items.length > 0 && {
        type: 'items',
        lines: items.map((i) => ({
          name: esc(i.name),
          detail: [i.variant ? esc(i.variant) : '', `× ${i.quantity}`]
            .filter(Boolean)
            .join(' &middot; '),
          imageUrl: i.imageUrl ?? null,
        })),
      },
      d.trackUrl
        ? { type: 'button', label: 'Track your order', href: d.trackUrl }
        : d.orderUrl && {
            type: 'button',
            label: 'View your order',
            href: d.orderUrl,
          },
      {
        type: 'note',
        html: 'Questions about your delivery? Reply to this email.',
      },
    ],
    footerNote: `You’re getting this because you ordered from ${esc(store)}.`,
  });
};
