import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  invoices,
  orders,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { ADMIN_WEB_AGENT, ActionScope, isUuid, money } from '../action.types';

/** As the Orders page labels them (status-variants.ts in the admin). */
export const ORDER_STATUS_LABEL: Record<string, string> = {
  paid: 'Paid',
  fulfilled: 'Fulfilled',
  awaiting_dispatch: 'Awaiting dispatch',
  lay_buy: 'Lay-buy',
  pending_payment: 'Pending',
  pending_whatsapp: 'Pending',
  draft: 'Draft',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
  partially_refunded: 'Partially refunded',
};
export const statusLabel = (s: string) => ORDER_STATUS_LABEL[s] ?? 'On hold';

export type OrderRow = {
  id: string;
  orderNumber: string;
  status: string;
  storeId: string;
  currency: string;
  totalMinor: number;
  total: string;
  originInventoryLocationId: string | null;
  customerName: string | null;
};

const letters = (s: string) => s.replace(/[^a-z]/gi, '').toLowerCase();
const ORDER_WORDS = ['order', 'orders', 'no'];

/**
 * Whether a number as given can be this record's: "208", "#208", "order
 * 208" or its own prefix ("ORD-208"), never another kind's ("QT-000208"
 * is a quote, not ORD-000208).
 */
export function samePrefix(ref: string, number: string, words: string[]) {
  const given = letters(ref);
  return !given || given === letters(number) || words.includes(given);
}

/**
 * Orders by id or by number ("ORD-000208", "000208" or "208"), in this
 * store only. Numbers are what merchants say; ids are what the tools
 * return. Returns the orders found and the references that matched none.
 */
export async function findOrders(
  database: db,
  scope: { companyId: string; storeId: string },
  refs: unknown,
): Promise<{ found: OrderRow[]; missing: string[] }> {
  const list = (Array.isArray(refs) ? refs : refs ? [refs] : [])
    .map((r) => String(r ?? '').trim())
    .filter(Boolean)
    .slice(0, 50);
  const ids = list.filter((r) => isUuid(r));
  const numbers = list.filter((r) => !isUuid(r));
  if (!list.length) return { found: [], missing: [] };

  // "208" or "000208" matches ORD-000208: the number's digits, unpadded.
  const digits = numbers
    .map((n) => n.replace(/\D/g, '').replace(/^0+/, ''))
    .filter(Boolean);
  const rows = await database
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      storeId: orders.storeId,
      currency: orders.currency,
      totalMinor: orders.totalMinor,
      total: orders.total,
      originInventoryLocationId: orders.originInventoryLocationId,
      customerName: customers.displayName,
    })
    .from(orders)
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .where(
      and(
        eq(orders.companyId, scope.companyId),
        eq(orders.storeId, scope.storeId),
        or(
          ids.length ? inArray(orders.id, ids) : sql`false`,
          numbers.length
            ? inArray(
                sql`lower(${orders.orderNumber})`,
                numbers.map((n) => n.toLowerCase()),
              )
            : sql`false`,
          digits.length
            ? inArray(
                sql`ltrim(regexp_replace(${orders.orderNumber}, '\\D', '', 'g'), '0')`,
                digits,
              )
            : sql`false`,
        ),
      ),
    )
    .execute();

  const found: OrderRow[] = [];
  const missing: string[] = [];
  for (const ref of list) {
    const lower = ref.toLowerCase();
    const d = ref.replace(/\D/g, '').replace(/^0+/, '');
    const matches = rows.filter(
      (r) =>
        r.id === ref ||
        r.orderNumber.toLowerCase() === lower ||
        (!isUuid(ref) &&
          d &&
          samePrefix(ref, r.orderNumber, ORDER_WORDS) &&
          r.orderNumber.replace(/\D/g, '').replace(/^0+/, '') === d),
    );
    // A bare number can match two prefixes (ORD-000208, SC-000208): take
    // the exact one, else refuse rather than guess.
    const exact = matches.filter(
      (r) => r.id === ref || r.orderNumber.toLowerCase() === lower,
    );
    const pick =
      exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : null;
    if (!pick) {
      missing.push(ref);
      continue;
    }
    if (!found.some((f) => f.id === pick.id)) {
      found.push({
        ...pick,
        totalMinor:
          Number(pick.totalMinor) || Math.round(Number(pick.total ?? 0) * 100),
      });
    }
  }
  return { found, missing };
}

/**
 * Whether the person may act on the order: the Orders page's rule. Their
 * own locations' orders, unless they may see every location.
 */
export async function canActOnOrder(
  locationAccess: LocationAccessService,
  scope: { userId: string; permissions: string[] },
  order: OrderRow,
) {
  try {
    await locationAccess.assertCanActAt(
      { id: scope.userId, permissions: scope.permissions },
      ADMIN_WEB_AGENT,
      order.originInventoryLocationId,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * What the customer still owes: the invoice's balance when the order has
 * an open one (Enterprise, or invoicing switched on), else its total less
 * the payments recorded against it. The payment service checks again,
 * exactly, when the payment is recorded.
 */
export async function owedMinor(
  database: db,
  companyId: string,
  order: OrderRow,
): Promise<{
  owedMinor: number;
  viaInvoice: boolean;
  invoiceStatus: string | null;
}> {
  const [inv] = await database
    .select({ status: invoices.status, balanceMinor: invoices.balanceMinor })
    .from(invoices)
    .where(
      and(
        eq(invoices.orderId, order.id),
        eq(invoices.type, 'invoice'),
        eq(invoices.companyId, companyId),
      ),
    )
    .limit(1)
    .execute();
  if (inv && inv.status !== 'paid' && inv.status !== 'void') {
    return {
      owedMinor: Number(inv.balanceMinor ?? 0) || order.totalMinor,
      viaInvoice: true,
      invoiceStatus: inv.status,
    };
  }
  const [{ paid }] = await database
    .select({
      paid: sql<number>`COALESCE(SUM(${payments.amountMinor}), 0)`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.orderId, order.id),
        eq(payments.companyId, companyId),
        eq(payments.status, 'succeeded'),
      ),
    )
    .execute();
  return {
    owedMinor: Math.max(0, order.totalMinor - Number(paid ?? 0)),
    viaInvoice: false,
    invoiceStatus: inv?.status ?? null,
  };
}

/** "ORD-000208 · Ada Okafor · ₦50,000.00" */
export const orderLabel = (o: OrderRow) =>
  [o.orderNumber, o.customerName, money(o.totalMinor / 100, o.currency)]
    .filter(Boolean)
    .join(' · ');

export const ordersRefError = (missing: string[]) =>
  `No order ${missing.map((m) => `"${m}"`).join(', ')} in this store. Look orders up with find_orders (or get_recent_orders); never make a number or id up.`;

/** Refs the model sent, checked for the scope it carries. */
export type OrderScope = ActionScope;
