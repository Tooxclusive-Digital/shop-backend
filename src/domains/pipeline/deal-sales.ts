import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  deals,
  invoices,
  orders,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';

/**
 * A deal has one quote: the one that isn't archived or deleted. Changes
 * go on that quote, which the deal follows; another quote only once it's
 * archived. Every way a quote reaches a deal (New quote, Add existing
 * quote, Add to a deal, storefront requests) checks this.
 */
export async function liveQuoteOf(
  tx: TxOrDb,
  dealId: string,
): Promise<{ id: string; quoteNumber: string | null } | null> {
  const [q] = (await tx
    .select({ id: quoteRequests.id, quoteNumber: quoteRequests.quoteNumber })
    .from(quoteRequests)
    .where(
      and(
        eq(quoteRequests.dealId, dealId),
        isNull(quoteRequests.deletedAt),
        ne(quoteRequests.status, 'archived'),
      ),
    )
    .limit(1)
    .execute()) as { id: string; quoteNumber: string | null }[];
  return q ?? null;
}

/** For a query on deals: the deal in the row has its quote already. */
export const dealHasLiveQuote = sql`EXISTS (
  SELECT 1 FROM ${quoteRequests} AS lq
  WHERE lq.deal_id = ${deals.id}
    AND lq.deleted_at IS NULL
    AND lq.status <> 'archived'
)`;

/** The refusal when a deal already has its quote. */
export function oneQuoteMessage(q: { quoteNumber: string | null }) {
  return `This deal already has ${q.quoteNumber ?? 'a quote'}. Change that quote instead, or archive it first.`;
}

/**
 * A deal's quotes, and the order and invoices they turned into, through
 * the links that already exist (converted_order_id, invoices.order_id):
 * the deal stores only the quote's link back to it. All amounts in true
 * minor units: quote and order totals are stored in naira and converted
 * here.
 */
export async function dealSales(tx: TxOrDb, companyId: string, dealId: string) {
  const quotes = (await tx
    .select({
      id: quoteRequests.id,
      quoteNumber: quoteRequests.quoteNumber,
      status: quoteRequests.status,
      totalMinor: quoteRequests.totalMinor,
      currency: quoteRequests.currency,
      sentAt: quoteRequests.sentAt,
      archivedAt: quoteRequests.archivedAt,
      createdAt: quoteRequests.createdAt,
      convertedOrderId: quoteRequests.convertedOrderId,
      convertedInvoiceId: quoteRequests.convertedInvoiceId,
    })
    .from(quoteRequests)
    .where(
      and(
        eq(quoteRequests.companyId, companyId),
        eq(quoteRequests.dealId, dealId),
        isNull(quoteRequests.deletedAt),
      ),
    )
    .orderBy(desc(quoteRequests.createdAt))
    .execute()) as {
    id: string;
    quoteNumber: string | null;
    status: string;
    totalMinor: number;
    currency: string | null;
    sentAt: Date | null;
    archivedAt: Date | null;
    createdAt: Date;
    convertedOrderId: string | null;
    convertedInvoiceId: string | null;
  }[];

  const orderIds = quotes
    .map((q) => q.convertedOrderId)
    .filter((id): id is string => !!id);
  const invoiceIds = quotes
    .map((q) => q.convertedInvoiceId)
    .filter((id): id is string => !!id);

  const [orderRows, invoiceRows] = await Promise.all([
    orderIds.length
      ? tx
          .select({
            id: orders.id,
            orderNumber: orders.orderNumber,
            status: orders.status,
            total: orders.total,
            currency: orders.currency,
          })
          .from(orders)
          .where(
            and(eq(orders.companyId, companyId), inArray(orders.id, orderIds)),
          )
          .execute()
      : [],
    orderIds.length || invoiceIds.length
      ? tx
          .select({
            id: invoices.id,
            number: invoices.number,
            status: invoices.status,
            totalMinor: invoices.totalMinor,
            paidMinor: invoices.paidMinor,
            balanceMinor: invoices.balanceMinor,
            currency: invoices.currency,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, companyId),
              eq(invoices.type, 'invoice'),
              or(
                orderIds.length
                  ? inArray(invoices.orderId, orderIds)
                  : undefined,
                invoiceIds.length
                  ? inArray(invoices.id, invoiceIds)
                  : undefined,
              ),
            ),
          )
          .execute()
      : [],
  ]);

  return {
    quotes: quotes.map(({ convertedInvoiceId: _i, ...q }) => ({
      ...q,
      totalMinor: Math.round(Number(q.totalMinor ?? 0) * 100),
    })),
    orders: (
      orderRows as {
        id: string;
        orderNumber: string;
        status: string;
        total: string | number;
        currency: string;
      }[]
    ).map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      currency: o.currency,
      totalMinor: Math.round(Number(o.total ?? 0) * 100),
    })),
    invoices: (
      invoiceRows as {
        id: string;
        number: string | null;
        status: string;
        totalMinor: number;
        paidMinor: number;
        balanceMinor: number;
        currency: string;
      }[]
    ).map((i) => ({
      ...i,
      totalMinor: Number(i.totalMinor),
      paidMinor: Number(i.paidMinor),
      balanceMinor: Number(i.balanceMinor),
    })),
  };
}
