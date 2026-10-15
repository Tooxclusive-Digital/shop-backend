import { and, eq, isNull } from 'drizzle-orm';
import { orders, quoteRequestItems } from 'src/infrastructure/drizzle/schema';

export type LineTax = {
  taxId: string | null;
  taxName: string | null;
  rateBps: number;
  inclusive: boolean;
};

export type QuoteLineTaxes = {
  /** A catalogue line's tax, by its variant. */
  forVariant(variantId: string | null | undefined): LineTax | null;
  /** A custom line's tax, by its name. */
  forCustom(name: string | null | undefined): LineTax | null;
};

const key = (name: string | null | undefined) =>
  (name ?? '').trim().toLowerCase();

/**
 * For an order made from a quote: each line's tax, as the quote set it.
 *
 * Orders have no tax of their own per line, so without this the tax
 * stayed on the quote: the order came to less than the quote, and so
 * did its invoice. The quote is the order's source, so its lines say
 * what each order line is taxed at: catalogue lines by variant, custom
 * lines by name. A line added to the order later that isn't on the quote
 * isn't taxed, as before.
 *
 * Null for an order that didn't come from a quote, or whose quote had no
 * tax: callers then do what they always did.
 */
export async function quoteLineTaxes(
  tx: any,
  companyId: string,
  orderId: string,
): Promise<QuoteLineTaxes | null> {
  const [order] = await tx
    .select({ quoteRequestId: orders.quoteRequestId })
    .from(orders)
    .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
    .limit(1)
    .execute();
  if (!order?.quoteRequestId) return null;

  const items = (await tx
    .select({
      variantId: quoteRequestItems.variantId,
      name: quoteRequestItems.nameSnapshot,
      taxId: quoteRequestItems.taxId,
      taxName: quoteRequestItems.taxName,
      rateBps: quoteRequestItems.taxRateBps,
      inclusive: quoteRequestItems.taxInclusive,
      exempt: quoteRequestItems.taxExempt,
    })
    .from(quoteRequestItems)
    .where(
      and(
        eq(quoteRequestItems.quoteRequestId, order.quoteRequestId),
        isNull(quoteRequestItems.deletedAt),
      ),
    )
    .execute()) as {
    variantId: string | null;
    name: string | null;
    taxId: string | null;
    taxName: string | null;
    rateBps: number;
    inclusive: boolean;
    exempt: boolean;
  }[];

  const byVariant = new Map<string, LineTax>();
  const byName = new Map<string, LineTax>();
  for (const it of items) {
    if (it.exempt || !it.taxId || !Number(it.rateBps)) continue;
    const tax: LineTax = {
      taxId: it.taxId,
      taxName: it.taxName,
      rateBps: Number(it.rateBps),
      inclusive: !!it.inclusive,
    };
    if (it.variantId) byVariant.set(it.variantId, tax);
    else byName.set(key(it.name), tax);
  }
  if (!byVariant.size && !byName.size) return null;

  return {
    forVariant: (variantId) =>
      variantId ? (byVariant.get(variantId) ?? null) : null,
    forCustom: (name) => byName.get(key(name)) ?? null,
  };
}

/** A line's tax columns (invoice lines' names), untaxed when null. */
export function lineTaxFields(t: LineTax | null | undefined) {
  return {
    taxId: t?.taxId ?? null,
    taxName: t?.taxName ?? null,
    taxRateBps: t?.rateBps ?? 0,
    taxInclusive: t?.inclusive ?? false,
  };
}
