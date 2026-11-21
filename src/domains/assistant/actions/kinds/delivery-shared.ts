import { and, eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customerAddresses,
  pickupLocations,
} from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { isUuid, money } from '../action.types';
import { AddressIn, addressLine } from './addresses';

/** A delivery charge is the order's delivery fee, never a one-off line. */
export const DELIVERY_WORDS =
  /\b(deliver(y|ies)?|shipping|dispatch|logistics|waybill)\b/i;

/** How an order reaches the customer, as orders.delivery_method_type. */
export type DeliveryType = 'shipping' | 'pickup' | 'in_store';

export const DELIVERY_LABEL: Record<DeliveryType, string> = {
  shipping: 'Delivery',
  pickup: 'Pickup',
  in_store: 'In store',
};

// How a merchant says it, to the order's delivery method.
const METHOD_WORDS: Record<string, DeliveryType> = {
  delivery: 'shipping',
  deliver: 'shipping',
  shipping: 'shipping',
  ship: 'shipping',
  dispatch: 'shipping',
  pickup: 'pickup',
  'pick up': 'pickup',
  'pick-up': 'pickup',
  collect: 'pickup',
  collection: 'pickup',
  in_store: 'in_store',
  'in store': 'in_store',
  'in-store': 'in_store',
  instore: 'in_store',
  'walk-in': 'in_store',
  'walk in': 'in_store',
  counter: 'in_store',
};

/** The method the model sent: undefined when none, error when unknown. */
export function deliveryTypeArg(
  value: unknown,
): DeliveryType | undefined | { error: string } {
  if (value === undefined || value === null || value === '') return undefined;
  const word = String(value).trim().toLowerCase();
  const type = METHOD_WORDS[word];
  if (!type) {
    return {
      error: `"${word.slice(0, 40)}" isn't a delivery method: use delivery, pickup or in_store.`,
    };
  }
  return type;
}

/**
 * One of this store's pickup points by id or name; the only one when the
 * store has just one and none was named.
 */
export async function pickPickup(
  database: db,
  scope: { companyId: string; storeId: string },
  ref: unknown,
): Promise<{ id: string; name: string } | { error: string }> {
  const rows = await database
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(
      and(
        eq(pickupLocations.companyId, scope.companyId),
        eq(pickupLocations.storeId, scope.storeId),
        eq(pickupLocations.isActive, true),
      ),
    )
    .execute();
  if (!rows.length) {
    return {
      error:
        'This store has no pickup points yet. They are added on the Pickup locations page (/pickup-locations); until then the order can be delivery or in store.',
    };
  }
  const want = typeof ref === 'string' ? ref.trim() : '';
  if (!want) {
    if (rows.length === 1) return rows[0];
    return {
      error: `Which pickup point? ${rows.map((r) => r.name).join(', ')}.`,
    };
  }
  if (isUuid(want)) {
    const byId = rows.find((r) => r.id === want);
    if (byId) return byId;
  }
  const lower = want.toLowerCase();
  const exact = rows.filter((r) => r.name.toLowerCase() === lower);
  const near = exact.length
    ? exact
    : rows.filter(
        (r) =>
          r.name.toLowerCase().includes(lower) ||
          lower.includes(r.name.toLowerCase()),
      );
  if (near.length === 1) return near[0];
  return {
    error: `No single pickup point matches "${want.slice(0, 60)}". This store's are: ${rows.map((r) => r.name).join(', ')}.`,
  };
}

/** "Delivery · ₦5,000.00", "Pickup - Lekki", "In store", "Not set". */
export function describeDelivery(
  type: string | null,
  label: string | null,
  fee: number,
  currency: string,
): string {
  if (type === 'in_store') return 'In store';
  if (type === 'pickup') return label || 'Pickup';
  if (type === 'shipping') {
    return [label || 'Delivery', money(fee, currency)].join(' · ');
  }
  return fee > 0 ? `Not set · ${money(fee, currency)}` : 'Not set';
}

/** An order's address snapshot as one line. */
export function orderAddressLine(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== 'object') return '—';
  const a = snapshot as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
  const line = addressLine({
    line1: str(a.line1 ?? a.address1 ?? a.addressLine1) ?? undefined,
    line2: str(a.line2 ?? a.address2 ?? a.addressLine2),
    city: str(a.city) ?? undefined,
    state: str(a.state),
    country: str(a.country) ?? undefined,
  });
  return line || '—';
}

/**
 * The customer's saved address matching this one (same street and city),
 * else a new saved address: their default for delivery when they have none.
 * Orders take their address from a saved one, as the order page does.
 */
export async function savedAddressFor(
  database: db,
  customersService: AdminCustomersService,
  companyId: string,
  customerId: string,
  address: AddressIn,
  actorUserId: string,
): Promise<string> {
  const saved = await database
    .select({
      id: customerAddresses.id,
      line1: customerAddresses.line1,
      city: customerAddresses.city,
    })
    .from(customerAddresses)
    .where(
      and(
        eq(customerAddresses.companyId, companyId),
        eq(customerAddresses.customerId, customerId),
      ),
    )
    .execute();
  const norm = (s: string | null | undefined) =>
    (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const same = saved.find(
    (a) =>
      norm(a.line1) === norm(address.line1) &&
      norm(a.city) === norm(address.city),
  );
  if (same) return same.id;
  const created = await customersService.createCustomerAddress(
    companyId,
    customerId,
    {
      label: saved.length ? 'Delivery' : 'Default',
      line1: address.line1,
      ...(address.line2 ? { line2: address.line2 } : {}),
      city: address.city,
      ...(address.state ? { state: address.state } : {}),
      country: address.country,
      isDefaultBilling: !saved.length,
      isDefaultShipping: !saved.length,
    } as never,
    actorUserId,
  );
  const id = (created as { id?: string })?.id;
  if (!id) throw new Error('The address was not saved.');
  return id;
}
