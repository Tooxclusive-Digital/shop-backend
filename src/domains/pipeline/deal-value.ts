import { and, asc, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import {
  dealProducts,
  deals,
  productVariants,
  quoteRequestItems,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';
import { lineName } from './deal-line-name';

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

type Line = {
  productId: string | null;
  variantId: string | null;
  name: string;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  position: number;
};

/** The quote's lines as deal lines: quote prices are naira, deals kobo. */
async function quoteLines(tx: TxOrDb, quoteId: string): Promise<Line[]> {
  const rows = (await tx
    .select({
      productId: quoteRequestItems.productId,
      variantId: quoteRequestItems.variantId,
      name: quoteRequestItems.nameSnapshot,
      variant: quoteRequestItems.variantSnapshot,
      sku: productVariants.sku,
      quantity: quoteRequestItems.quantity,
      unitPrice: quoteRequestItems.unitPriceMinor,
    })
    .from(quoteRequestItems)
    .leftJoin(
      productVariants,
      eq(productVariants.id, quoteRequestItems.variantId),
    )
    .where(
      and(
        eq(quoteRequestItems.quoteRequestId, quoteId),
        isNull(quoteRequestItems.deletedAt),
      ),
    )
    .orderBy(asc(quoteRequestItems.position))
    .execute()) as {
    productId: string | null;
    variantId: string | null;
    name: string;
    variant: string | null;
    sku: string | null;
    quantity: number;
    unitPrice: number | null;
  }[];
  return rows.map((r, position) => ({
    productId: r.productId,
    variantId: r.variantId,
    name: lineName(r.name, r.variant).slice(0, 200),
    sku: r.sku ?? null,
    quantity: Number(r.quantity),
    unitPriceMinor: Math.round(Number(r.unitPrice ?? 0) * 100),
    position,
  }));
}

const sameLines = (a: Line[], b: Line[]) =>
  a.length === b.length &&
  a.every(
    (l, i) =>
      l.productId === b[i].productId &&
      l.variantId === b[i].variantId &&
      l.name === b[i].name &&
      l.quantity === b[i].quantity &&
      l.unitPriceMinor === b[i].unitPriceMinor,
  );

/**
 * Brings a deal in step with its current quote, whenever the quote is
 * recalculated (lines, quantities, VAT, discount, shipping), archived,
 * restored or deleted:
 *
 * - its products become the quote's lines, so the deal shows what the
 *   customer was actually quoted. While a quote is current the deal's
 *   products are read-only (DealProductsService), so the two can't
 *   drift. With no current quote they're left as they were;
 * - its value, if it follows, becomes the quote's total, else the
 *   products'. A typed value stays.
 *
 * The version moves once if anything changed, as for any change to a deal.
 */
export async function syncDealWithQuote(tx: TxOrDb, dealId: string) {
  const [deal] = (await tx
    .select({
      companyId: deals.companyId,
      valueMinor: deals.valueMinor,
      follows: deals.valueFollowsProducts,
    })
    .from(deals)
    .where(eq(deals.id, dealId))
    .limit(1)
    .execute()) as {
    companyId: string;
    valueMinor: number;
    follows: boolean;
  }[];
  if (!deal) return;

  let changed = false;
  const quote = await valueQuote(tx, dealId);
  if (quote) {
    const next = await quoteLines(tx, quote.id);
    const current = (await tx
      .select({
        productId: dealProducts.productId,
        variantId: dealProducts.variantId,
        name: dealProducts.name,
        sku: dealProducts.sku,
        quantity: dealProducts.quantity,
        unitPriceMinor: dealProducts.unitPriceMinor,
        position: dealProducts.position,
      })
      .from(dealProducts)
      .where(eq(dealProducts.dealId, dealId))
      .orderBy(asc(dealProducts.position))
      .execute()) as Line[];
    if (
      !sameLines(
        current.map((l) => ({
          ...l,
          unitPriceMinor: Number(l.unitPriceMinor),
        })),
        next,
      )
    ) {
      await tx
        .delete(dealProducts)
        .where(eq(dealProducts.dealId, dealId))
        .execute();
      if (next.length) {
        await tx
          .insert(dealProducts)
          .values(
            next.map((l) => ({ ...l, companyId: deal.companyId, dealId })),
          )
          .execute();
      }
      changed = true;
    }
  }

  const value = deal.follows
    ? await automaticValue(tx, dealId)
    : Number(deal.valueMinor);
  if (value !== Number(deal.valueMinor)) changed = true;

  if (!changed) return;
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
