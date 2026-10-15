import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import {
  dealProducts,
  deals,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';

/**
 * A deal's value, when nobody has typed one: its current quote's total,
 * which is the real figure the customer was sent (tax, discount and
 * shipping in), else its products' total. deals.value_follows_products
 * is that switch: true, the value works itself out here; false, it was
 * typed and stays.
 *
 * Quotes keep whole naira; deals keep kobo.
 */

/**
 * The quote a deal's value follows: its latest that has a price and
 * isn't archived or deleted. A draft with no lines yet doesn't count, so
 * starting a quote never sets a deal to nothing.
 */
export async function valueQuote(tx: TxOrDb, dealId: string) {
  const [q] = (await tx
    .select({
      id: quoteRequests.id,
      quoteNumber: quoteRequests.quoteNumber,
      totalMinor: quoteRequests.totalMinor,
      taxMinor: quoteRequests.taxMinor,
    })
    .from(quoteRequests)
    .where(
      and(
        eq(quoteRequests.dealId, dealId),
        isNull(quoteRequests.deletedAt),
        // Status, not archived_at: un-archiving a quote keeps the date.
        ne(quoteRequests.status, 'archived'),
        gt(quoteRequests.totalMinor, 0),
      ),
    )
    .orderBy(desc(quoteRequests.createdAt))
    .limit(1)
    .execute()) as {
    id: string;
    quoteNumber: string | null;
    totalMinor: number;
    taxMinor: number;
  }[];
  if (!q) return null;
  return {
    id: q.id,
    quoteNumber: q.quoteNumber,
    totalMinor: Math.round(Number(q.totalMinor) * 100),
    taxMinor: Math.round(Number(q.taxMinor ?? 0) * 100),
  };
}

/** What the value would be if it follows: the quote, else the products. */
export async function automaticValue(tx: TxOrDb, dealId: string) {
  const quote = await valueQuote(tx, dealId);
  if (quote) return quote.totalMinor;
  const [sum] = await tx
    .select({
      total: sql<string>`coalesce(sum(${dealProducts.quantity} * ${dealProducts.unitPriceMinor}), 0)`,
    })
    .from(dealProducts)
    .where(eq(dealProducts.dealId, dealId))
    .execute();
  return Number(sum?.total ?? 0);
}

/**
 * Brings a following deal's value back in step, after its quote changes
 * (lines, VAT, discount, shipping), is archived or deleted, or a new one
 * is priced. A typed value stays. The version moves with the value, as
 * for any change to a deal.
 */
export async function syncDealValue(tx: TxOrDb, dealId: string) {
  const [deal] = (await tx
    .select({
      valueMinor: deals.valueMinor,
      follows: deals.valueFollowsProducts,
    })
    .from(deals)
    .where(eq(deals.id, dealId))
    .limit(1)
    .execute()) as { valueMinor: number; follows: boolean }[];
  if (!deal || !deal.follows) return;

  const value = await automaticValue(tx, dealId);
  if (value === Number(deal.valueMinor)) return;
  await tx
    .update(deals)
    .set({
      valueMinor: value,
      version: sql`${deals.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(deals.id, dealId))
    .execute();
}
