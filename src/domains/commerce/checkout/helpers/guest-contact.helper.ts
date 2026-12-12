/** Who a guest said they were at checkout, for keeping them as a customer. */
export type GuestContact = {
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
};

type CheckoutContactFields = {
  email?: string | null;
  shippingAddress?: Record<string, unknown> | null;
  billingAddress?: Record<string, unknown> | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/**
 * The guest's email, name and phone from a checkout, or null without a
 * usable email: email is what a repeat guest is matched on.
 *
 * The name and phone come from one address, never mixed: the billing
 * address first (the person paying), else the shipping one, which can be
 * someone else's when it's a gift. Trimmed to fit the customer columns.
 */
export function guestContactFromCheckout(
  co: CheckoutContactFields,
): GuestContact | null {
  const addresses = [co.billingAddress, co.shippingAddress].filter(
    (a): a is Record<string, unknown> => !!a && typeof a === 'object',
  );

  const email = (
    text(co.email, 255) ??
    addresses.map((a) => text(a.email, 255)).find(Boolean) ??
    null
  )?.toLowerCase();
  if (!email || !EMAIL.test(email)) return null;

  const person = addresses.find(
    (a) => text(a.firstName, 100) || text(a.lastName, 100) || text(a.phone, 50),
  );

  return {
    email,
    firstName: text(person?.firstName, 100),
    lastName: text(person?.lastName, 100),
    phone: text(person?.phone, 50),
  };
}
