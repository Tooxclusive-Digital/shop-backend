type OrderAddressLike = {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  [key: string]: unknown;
};

type OrderCustomerLike = {
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  defaultShippingAddress?: OrderAddressLike | null;
  defaultBillingAddress?: OrderAddressLike | null;
};

/**
 * For the Expo admin app 1.1.1 only (no X-App-Version, see isLegacyApp);
 * 2.0.0 reads the order's `customer`. 1.1.1 shows just the order's own
 * address (name, address1, "city, state", country) and hides the section
 * when there is none, so in-store and till sales showed nobody. When the
 * order has no address but has a customer, their details go into
 * `shippingAddress`:
 *
 * - their default address, if they have one saved;
 * - otherwise their name, with phone and email on the lines below
 *   (address1 and city are the two free lines the app prints).
 *
 * Display only: the app never sends the order's address back (its Edit
 * Customer sends just the customer id). See
 * docs/app-next-release/order-customer-without-address.md.
 */
export function customerAsAppAddress<
  T extends {
    shippingAddress?: unknown;
    billingAddress?: unknown;
    customer?: OrderCustomerLike | null;
  },
>(order: T): T {
  const c = order.customer;
  if (order.shippingAddress || order.billingAddress || !c) return order;

  const firstName = c.firstName ?? c.displayName ?? c.companyName ?? null;
  const lastName = c.firstName ? (c.lastName ?? null) : null;
  const saved = c.defaultShippingAddress ?? c.defaultBillingAddress ?? null;

  const shippingAddress: OrderAddressLike = saved
    ? {
        ...saved,
        firstName: saved.firstName ?? firstName,
        lastName: saved.firstName ? (saved.lastName ?? null) : lastName,
      }
    : {
        firstName,
        lastName,
        phone: c.phone ?? null,
        address1: c.phone ?? c.email ?? null,
        city: c.phone ? (c.email ?? null) : null,
      };

  return { ...order, shippingAddress };
}
