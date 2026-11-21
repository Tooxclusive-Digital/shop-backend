import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companySubscriptions,
  customerAddresses,
  customers,
  inventoryItems,
  productVariants,
  products,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';
import { orderAddressFromSaved } from 'src/domains/commerce/orders/order-address';
import { isUuid, money, numberArg } from '../action.types';

export const MAX_LINES = 30;

/** Enterprise starts orders on Payment First, as the create page does;
 * every other plan is always Stock First. */
export async function defaultFulfilmentModel(database: db, companyId: string) {
  const [sub] = await database
    .select({ planName: subscriptionPlans.name })
    .from(companySubscriptions)
    .innerJoin(
      subscriptionPlans,
      eq(companySubscriptions.planId, subscriptionPlans.id),
    )
    .where(eq(companySubscriptions.companyId, companyId))
    .limit(1)
    .execute();
  return isEnterprisePlan(sub?.planName) ? 'payment_first' : 'stock_first';
}

export type OrderCustomer = {
  id: string;
  displayName: string;
  billingEmail: string | null;
  phone: string | null;
  shippingAddress: ReturnType<typeof orderAddressFromSaved> | null;
  billingAddress: ReturnType<typeof orderAddressFromSaved> | null;
  addressLine: string | null;
};

/**
 * A customer of this store, with the addresses an order takes from them:
 * their default delivery address (else the first saved) and billing (else
 * delivery), as the order page picks them (customerOrderAddresses).
 */
export async function customerForOrder(
  database: db,
  scope: { companyId: string; storeId: string },
  customerId: string,
): Promise<OrderCustomer | null> {
  const [c] = await database
    .select({
      id: customers.id,
      displayName: customers.displayName,
      billingEmail: customers.billingEmail,
      phone: customers.phone,
    })
    .from(customers)
    .where(
      and(
        eq(customers.companyId, scope.companyId),
        eq(customers.id, customerId),
        or(eq(customers.storeId, scope.storeId), isNull(customers.storeId)),
      ),
    )
    .limit(1)
    .execute();
  if (!c) return null;
  const saved = await database
    .select()
    .from(customerAddresses)
    .where(eq(customerAddresses.customerId, c.id))
    .orderBy(customerAddresses.createdAt)
    .execute();
  const ship = saved.find((a) => a.isDefaultShipping) ?? saved[0];
  const bill = saved.find((a) => a.isDefaultBilling) ?? ship;
  return {
    ...c,
    shippingAddress: ship ? orderAddressFromSaved(ship, c) : null,
    billingAddress: bill ? orderAddressFromSaved(bill, c) : null,
    addressLine: ship
      ? [ship.line1, ship.city, ship.state].filter(Boolean).join(', ')
      : null,
  };
}

export type ProductLine = {
  kind: 'product';
  variantId: string;
  productId: string;
  name: string;
  variantLabel: string | null;
  quantity: number;
  /** What the customer pays each: the price given, else the variant's. */
  unitPrice: number;
  /** A price the merchant gave, sent on; null leaves the backend's own. */
  priceGiven: number | null;
  currency: string;
  /** Free to sell at the location (on hand less held), if one was given. */
  sellable: number | null;
};
export type CustomLine = {
  kind: 'custom';
  name: string;
  quantity: number;
  unitPrice: number;
};
export type Line = ProductLine | CustomLine;

/**
 * The lines the model sent: products by variant (or a product with one
 * variant) and quantity, an optional price, and one-off lines (a delivery
 * charge, a bespoke item) by name and price. In this store only.
 */
export async function resolveLines(
  database: db,
  scope: { companyId: string; storeId: string },
  itemsArg: unknown,
  customArg: unknown,
  locationId: string | null,
): Promise<{ lines: Line[] } | { error: string }> {
  const items = Array.isArray(itemsArg) ? itemsArg : [];
  const custom = Array.isArray(customArg) ? customArg : [];
  if (!items.length && !custom.length) {
    return {
      error:
        'Pass items: each with a variantId (or productId) and quantity, from get_products. One-off lines go in customItems with a name and price.',
    };
  }
  if (items.length + custom.length > MAX_LINES) {
    return { error: `At most ${MAX_LINES} lines on one card.` };
  }

  const wanted = items.map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    return {
      id: isUuid(i.variantId)
        ? String(i.variantId)
        : isUuid(i.productId)
          ? String(i.productId)
          : null,
      raw: String(i.variantId ?? i.productId ?? ''),
      // The variant as the merchant named it ("Queen", "S / Green"), for a
      // product with options passed by its product id.
      variant:
        typeof i.variant === 'string' && i.variant.trim()
          ? i.variant.trim()
          : null,
      quantity: numberArg(i.quantity) ?? 1,
      price: numberArg(i.price ?? i.unitPrice),
    };
  });
  const bad = wanted.find((w) => !w.id);
  if (bad) {
    return {
      error: `"${bad.raw.slice(0, 60)}" isn't a product id. Look the products up with get_products; never make one up.`,
    };
  }
  for (const w of wanted) {
    if (!Number.isInteger(w.quantity) || w.quantity < 1) {
      return { error: 'Quantities must be whole numbers, 1 or more.' };
    }
    if (w.price !== undefined && !(w.price > 0)) {
      return {
        error:
          'Prices must be above 0. For something given free, keep its price and give a discount instead.',
      };
    }
  }

  const load = (ids: string[]) =>
    ids.length
      ? database
          .select({
            variantId: productVariants.id,
            productId: productVariants.productId,
            title: productVariants.title,
            regularPrice: productVariants.regularPrice,
            salePrice: productVariants.salePrice,
            currency: productVariants.currency,
            productName: products.name,
          })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(
            and(
              eq(productVariants.companyId, scope.companyId),
              eq(products.storeId, scope.storeId),
              isNull(productVariants.deletedAt),
              isNull(products.deletedAt),
              or(
                inArray(productVariants.id, ids),
                inArray(productVariants.productId, ids),
              ),
            ),
          )
          .execute()
      : Promise.resolve([]);
  let rows = await load([...new Set(wanted.map((w) => w.id!))]);
  // An id copied with a character or two wrong (models do) is put right
  // when exactly one of the store's products or variants is that close.
  const unmatched = wanted.filter(
    (w) => !rows.some((r) => r.variantId === w.id || r.productId === w.id),
  );
  if (unmatched.length) {
    await correctMistypedIds(database, scope, unmatched);
    rows = await load([...new Set(wanted.map((w) => w.id!))]);
  }

  const stock = new Map<string, number>();
  if (locationId && rows.length) {
    const levels = await database
      .select({
        variantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, scope.companyId),
          eq(inventoryItems.locationId, locationId),
          inArray(
            inventoryItems.productVariantId,
            rows.map((r) => r.variantId),
          ),
        ),
      )
      .execute();
    for (const l of levels) {
      stock.set(
        l.variantId,
        Math.max(0, l.available - l.reserved - (l.safetyStock ?? 0)),
      );
    }
  }

  const lines: Line[] = [];
  for (const w of wanted) {
    let row = rows.find((r) => r.variantId === w.id);
    if (!row) {
      const ofProduct = rows.filter((r) => r.productId === w.id);
      const named = w.variant ? pickVariant(ofProduct, w.variant) : null;
      if (named) {
        row = named;
      } else if (ofProduct.length > 1) {
        return {
          error: `${ofProduct[0].productName} has ${ofProduct.length} variants: ${ofProduct
            .map((v) => `${v.title ?? 'Default'} (variantId ${v.variantId})`)
            .join(
              ', ',
            )}. Call again with the variantId of the one the merchant named; ask which only if they didn't say.`,
        };
      } else {
        row = ofProduct[0];
      }
    }
    if (!row) {
      return {
        error: `${w.raw} isn't a product in this store. Look it up with get_products.`,
      };
    }
    const listPrice = Number(row.salePrice ?? row.regularPrice);
    const variantLabel =
      row.title && row.title !== 'Default Title' ? row.title : null;
    lines.push({
      kind: 'product',
      variantId: row.variantId,
      productId: row.productId,
      name: row.productName,
      variantLabel,
      quantity: w.quantity,
      unitPrice: w.price ?? listPrice,
      priceGiven: w.price ?? null,
      currency: row.currency,
      sellable: locationId ? (stock.get(row.variantId) ?? 0) : null,
    });
  }
  for (const raw of custom) {
    const c = (raw ?? {}) as Record<string, unknown>;
    const name = typeof c.name === 'string' ? c.name.trim().slice(0, 200) : '';
    const price = numberArg(c.price ?? c.unitPrice);
    const quantity = numberArg(c.quantity) ?? 1;
    if (!name || price === undefined || !(price > 0)) {
      return {
        error: 'Each one-off line needs a name and a price above zero.',
      };
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return { error: 'Quantities must be whole numbers, 1 or more.' };
    }
    lines.push({ kind: 'custom', name, quantity, unitPrice: price });
  }
  return { lines };
}

/** Characters that differ between two ids of the same length. */
const distance = (a: string, b: string) => {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
};

/**
 * Ids are random, so one that's a character or two from a real id of this
 * store's products is that id mistyped, not another record: two real ids
 * that close don't happen. Only ids that match nothing are looked at, and
 * only a single near match is taken.
 */
async function correctMistypedIds(
  database: db,
  scope: { companyId: string; storeId: string },
  wanted: { id: string | null }[],
) {
  if (!wanted.some((w) => w.id)) return;
  const known = await database
    .select({
      variantId: productVariants.id,
      productId: productVariants.productId,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        eq(productVariants.companyId, scope.companyId),
        eq(products.storeId, scope.storeId),
        isNull(productVariants.deletedAt),
        isNull(products.deletedAt),
      ),
    )
    .execute();
  const all = [...new Set(known.flatMap((k) => [k.variantId, k.productId]))];
  const exists = new Set(all);
  for (const w of wanted) {
    if (!w.id || exists.has(w.id)) continue;
    const near = all.filter((id) => distance(id, w.id!.toLowerCase()) <= 2);
    if (near.length === 1) w.id = near[0];
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * The variant the merchant named among a product's: the same title, else
 * the only one whose title holds every word they said ("green small" for
 * "S / Green" doesn't match; "Queen" for "Queen" does).
 */
function pickVariant<T extends { title: string | null }>(
  variants: T[],
  name: string,
): T | null {
  const want = words(name);
  if (!want.length) return null;
  const exact = variants.filter(
    (v) => words(v.title ?? '').join(' ') === want.join(' '),
  );
  if (exact.length === 1) return exact[0];
  const holding = variants.filter((v) => {
    const have = words(v.title ?? '');
    return want.every((w) => have.includes(w));
  });
  return holding.length === 1 ? holding[0] : null;
}

export const lineLabel = (l: Line) =>
  l.kind === 'product' && l.variantLabel
    ? `${l.name} · ${l.variantLabel}`
    : l.name;

/** Card rows: "2 × ₦185,000.00" for each line, and a subtotal. */
export function lineRows(lines: Line[], currency: string, href?: string) {
  const rows = lines.map((l) => ({
    label: lineLabel(l),
    before: '—',
    after: `${l.quantity} × ${money(l.unitPrice, currency)}`,
    ...(href ? { href } : {}),
  }));
  const subtotal = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  return { rows, subtotal };
}

/** Lines short of stock at the location, for a Stock First order. */
export const shortLines = (lines: Line[]) =>
  lines.filter(
    (l): l is ProductLine =>
      l.kind === 'product' && l.sellable !== null && l.quantity > l.sellable,
  );
