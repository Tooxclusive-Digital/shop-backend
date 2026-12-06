import { PLATFORM_BRAND, esc, renderEmail } from '../layout';

export interface DeliveryAlertTemplateData {
  /** new: an order needs delivery. assigned: a manager gave it to you. */
  kind: 'new' | 'assigned';
  storeName: string;
  orderNumber: string;
  /** Where it's going, e.g. "Lekki, Lagos". */
  area?: string | null;
  itemCount: number;
  /** Packed and ready to go, or still being packed. */
  packed: boolean;
  /** Where it leaves from. */
  locationName?: string | null;
  /** Who gave it to you, for assigned. */
  assignedBy?: string | null;
  deliveryUrl: string;
}

export const deliveryAlertSubject = (d: DeliveryAlertTemplateData) =>
  d.kind === 'assigned'
    ? `[${d.storeName}] Delivery ${d.orderNumber} is yours`
    : `[${d.storeName}] Order ${d.orderNumber} needs delivery`;

/** To riders: an order needs delivery, or one was given to them. */
export const deliveryAlertHtml = (d: DeliveryAlertTemplateData): string => {
  const items = `${d.itemCount} item${d.itemCount === 1 ? '' : 's'}`;
  const where = d.area ? ` to ${esc(d.area)}` : '';
  const headline =
    d.kind === 'assigned'
      ? `Order ${d.orderNumber} is yours to deliver`
      : `Order ${d.orderNumber} needs delivery`;
  const intro =
    d.kind === 'assigned'
      ? `${d.assignedBy ? esc(d.assignedBy) : 'A manager'} gave you this delivery: ${items}${where}.`
      : `${items}${where}. ${d.packed ? 'It’s packed and ready to go.' : 'It’s being packed, so you can take it now and go once it’s ready.'}`;

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: headline,
    preheader: `${items}${d.area ? ` to ${d.area}` : ''}.`,
    eyebrow: d.storeName,
    headline,
    intro,
    blocks: [
      {
        type: 'facts',
        rows: [
          d.area && { label: 'Going to', value: esc(d.area) },
          { label: 'Items', value: esc(items) },
          d.locationName && {
            label: 'Leaves from',
            value: esc(d.locationName),
          },
          {
            label: 'Packed',
            value: d.packed ? 'Yes' : 'Not yet',
          },
        ],
      },
      {
        type: 'button',
        label: d.kind === 'assigned' ? 'Open the delivery' : 'See the delivery',
        href: d.deliveryUrl,
      },
    ],
    footerNote:
      'You’re getting this because you deliver orders. Each person can turn Deliveries emails off in Profile → Notifications.',
  });
};
