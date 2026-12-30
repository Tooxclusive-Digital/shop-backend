// What the storefront's order page is allowed to see, and nothing more.
//
// GET /storefront/orders/:id is public to anyone holding the link (the link
// in the customer's confirmation email), so it must never pass the order row
// through as-is. It used to, along with every order event: the IP address
// the order came from, staff user ids and internal event messages, Zoho ids
// and sync errors, and each line's unitCost — the merchant's cost price.
// Every field below is listed on purpose; add to it the same way.

export type StorefrontOrderAddress = {
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

export type StorefrontPickupLocation = {
  name: string;
  address1: string | null;
  address2: string | null;
  state: string | null;
  instructions: string | null;
};

export type StorefrontOrderItem = {
  id: string;
  /** What was bought, for the merchant's Google Analytics and Meta Pixel. */
  productId: string | null;
  /** A booked service, which has no product. */
  serviceId: string | null;
  name: string;
  variantTitle: string | null;
  quantity: number;
  unitPrice: string | null;
  lineTotal: string | null;
  imageUrl: string | null;
};

export type StorefrontOrderPayment = {
  id: string;
  method: string | null;
  status: string | null;
  provider: string | null;
  amountMinor: number;
  currency: string | null;
  createdAt: Date | string | null;
  evidenceCount: number;
};

export type StorefrontOrderView = {
  id: string;
  orderNumber: string;
  status: string;
  currency: string;
  createdAt: Date | string | null;
  paidAt: Date | string | null;
  fulfilledAt: Date | string | null;
  deliveryMethodType: string | null;
  shippingMethodLabel: string | null;
  shippingAddress: StorefrontOrderAddress | null;
  pickupLocation: StorefrontPickupLocation | null;
  contact: { firstName: string | null; email: string | null };
  paymentMethodType: string | null;
  paymentProvider: string | null;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  shippingTotal: string;
  total: string;
  /** True when taxTotal is already inside the prices (shown as "includes
   * VAT"), false when it was added on top (shown as its own line). */
  taxIncluded: boolean;
  items: StorefrontOrderItem[];
  payment: StorefrontOrderPayment | null;
  alreadyPaidMinor: number;
  remainingMinor: number;
  amountDueNowMinor: number;
};

type Row = Record<string, any>;

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v : null;

const toKobo = (v: unknown) => Math.round(Number(v ?? 0) * 100);

function address(raw: unknown): StorefrontOrderAddress | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Row;
  const view: StorefrontOrderAddress = {
    firstName: text(a.firstName),
    lastName: text(a.lastName),
    phone: text(a.phone),
    address1: text(a.address1 ?? a.line1),
    address2: text(a.address2 ?? a.line2),
    city: text(a.city),
    state: text(a.state),
    postalCode: text(a.postalCode),
    country: text(a.country),
  };
  // A pickup checkout stores a billing "address" that is only an email;
  // that is a contact, not somewhere to send anything.
  return view.address1 || view.city ? view : null;
}

/**
 * The order has no record of whether its tax was inclusive, but its totals
 * say: an inclusive tax is already inside the subtotal, so the total adds
 * up without it.
 */
function isTaxIncluded(order: Row): boolean {
  const tax = toKobo(order.taxTotal);
  if (tax <= 0) return false;
  const withoutTax =
    toKobo(order.subtotal) -
    toKobo(order.discountTotal) +
    toKobo(order.shippingTotal);
  return Math.abs(toKobo(order.total) - withoutTax) <= 1;
}

export function toStorefrontOrderView(input: {
  order: Row;
  items: Row[];
  pickupLocation: Row | null;
  customer: { firstName?: string | null; billingEmail?: string | null } | null;
  payment: Row | null;
  evidenceCount: number;
  alreadyPaidMinor: number;
  remainingMinor: number;
  amountDueNowMinor: number;
}): StorefrontOrderView {
  const { order, pickupLocation, customer, payment } = input;
  const shipping = (order.shippingAddress ?? null) as Row | null;
  const billing = (order.billingAddress ?? null) as Row | null;
  const isPickup = order.deliveryMethodType === 'pickup';

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    currency: order.currency,
    createdAt: order.createdAt ?? null,
    paidAt: order.paidAt ?? null,
    fulfilledAt: order.fulfilledAt ?? null,
    deliveryMethodType: order.deliveryMethodType ?? null,
    shippingMethodLabel: text(order.shippingMethodLabel),
    shippingAddress: isPickup ? null : address(shipping),
    pickupLocation:
      isPickup && pickupLocation
        ? {
            name: pickupLocation.name,
            address1: text(pickupLocation.address?.address1),
            address2: text(pickupLocation.address?.address2),
            state: text(pickupLocation.state),
            instructions: text(pickupLocation.instructions),
          }
        : null,
    contact: {
      firstName:
        text(shipping?.firstName) ??
        text(billing?.firstName) ??
        text(customer?.firstName),
      email:
        text(billing?.email) ??
        text(shipping?.email) ??
        text(customer?.billingEmail),
    },
    paymentMethodType: order.paymentMethodType ?? null,
    paymentProvider: order.paymentProvider ?? null,
    subtotal: String(order.subtotal ?? '0'),
    discountTotal: String(order.discountTotal ?? '0'),
    taxTotal: String(order.taxTotal ?? '0'),
    shippingTotal: String(order.shippingTotal ?? '0'),
    total: String(order.total ?? '0'),
    taxIncluded: isTaxIncluded(order),
    items: input.items.map((it) => ({
      id: it.id,
      productId: it.productId ?? null,
      serviceId: it.serviceId ?? null,
      name: it.name ?? 'Item',
      variantTitle: text(it.metadata?.variantTitle),
      quantity: Number(it.quantity ?? 0),
      unitPrice: it.unitPrice ?? null,
      lineTotal: it.lineTotal ?? null,
      imageUrl: it.imageUrl ?? null,
    })),
    payment: payment
      ? {
          id: payment.id,
          method: payment.method ?? null,
          status: payment.status ?? null,
          provider: payment.provider ?? null,
          amountMinor: Number(payment.amountMinor ?? 0),
          currency: payment.currency ?? null,
          createdAt: payment.createdAt ?? null,
          evidenceCount: input.evidenceCount,
        }
      : null,
    alreadyPaidMinor: input.alreadyPaidMinor,
    remainingMinor: input.remainingMinor,
    amountDueNowMinor: input.amountDueNowMinor,
  };
}
