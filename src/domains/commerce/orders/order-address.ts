// The shape every order address is stored in (storefront checkout, the order
// page's "change customer", and manual orders), so the admin order page and
// everything else reading orders.shipping_address / billing_address see the
// same keys whichever path wrote it.

export type OrderAddressSnapshot = {
  customerAddressId: string | null;
  label: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

type CustomerContact = {
  billingEmail?: string | null;
  phone?: string | null;
} | null;

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v : null;

// A saved customer address (line1/line2) as an order address.
export function orderAddressFromSaved(
  address: {
    id: string;
    label?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  },
  customer: CustomerContact,
): OrderAddressSnapshot {
  return {
    customerAddressId: address.id,
    label: address.label ?? null,
    firstName: address.firstName ?? null,
    lastName: address.lastName ?? null,
    email: customer?.billingEmail ?? null,
    phone: address.phone ?? customer?.phone ?? null,
    address1: address.line1 ?? null,
    address2: address.line2 ?? null,
    city: address.city ?? null,
    state: address.state ?? null,
    postalCode: address.postalCode ?? null,
    country: address.country ?? null,
  };
}

// An address sent by a client. Admin forms sent a saved address's own
// line1/line2 keys, which the order page never displays; map them across and
// fill the contact details from the customer. Other keys are kept as sent.
export function normalizeOrderAddress(
  address: Record<string, any> | null | undefined,
  customer: CustomerContact,
): Record<string, any> | null {
  if (!address || typeof address !== 'object') return null;

  const { line1, line2, ...rest } = address;

  return {
    ...rest,
    address1: text(rest.address1) ?? text(line1),
    address2: text(rest.address2) ?? text(line2),
    email: text(rest.email) ?? customer?.billingEmail ?? null,
    phone: text(rest.phone) ?? customer?.phone ?? null,
  };
}
