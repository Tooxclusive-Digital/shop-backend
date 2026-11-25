import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  quoteRequestItems,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { QuoteSendService } from 'src/domains/commerce/quote/quote-send.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  PreviewRow,
  Prepared,
  isUuid,
  money,
  numberArg,
} from '../action.types';
import { DELIVERY_WORDS } from './delivery-shared';
import { samePrefix } from './orders-shared';

const QUOTE_WORDS = ['quote', 'quotes', 'rfq', 'no'];
import { ProductLine, resolveLines } from './order-lines-shared';

// Every amount on a quote is whole naira, despite the *_minor names
// (quote.service.ts says so where it stores them).

type QuoteRow = {
  id: string;
  quoteNumber: string | null;
  status: string;
  customerId: string | null;
  customerName: string | null;
  customerEmail: string | null;
  currency: string;
  totalMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  discountPercent: string | null;
  shippingMinor: number;
  convertedOrderId: string | null;
  sentAt: Date | null;
  expiresAt: Date | null;
};

/** A quote of this store by number ("QT-000017", "17") or id. */
export async function findQuote(
  database: db,
  scope: { companyId: string; storeId: string },
  refArg: unknown,
): Promise<QuoteRow | { error: string }> {
  const ref = String(refArg ?? '').trim();
  if (!ref) {
    return {
      error:
        'Which quote? Pass quote: its number or id (get_quotes lists them).',
    };
  }
  const digits = ref.replace(/\D/g, '').replace(/^0+/, '');
  const found = await database
    .select({
      id: quoteRequests.id,
      quoteNumber: quoteRequests.quoteNumber,
      status: quoteRequests.status,
      customerId: quoteRequests.customerId,
      customerName: quoteRequests.customerName,
      customerEmail: quoteRequests.customerEmail,
      currency: quoteRequests.currency,
      totalMinor: quoteRequests.totalMinor,
      subtotalMinor: quoteRequests.subtotalMinor,
      discountMinor: quoteRequests.discountMinor,
      discountPercent: quoteRequests.discountPercent,
      shippingMinor: quoteRequests.shippingMinor,
      convertedOrderId: quoteRequests.convertedOrderId,
      sentAt: quoteRequests.sentAt,
      expiresAt: quoteRequests.expiresAt,
    })
    .from(quoteRequests)
    .where(
      and(
        eq(quoteRequests.companyId, scope.companyId),
        eq(quoteRequests.storeId, scope.storeId),
        isNull(quoteRequests.deletedAt),
        isUuid(ref)
          ? eq(quoteRequests.id, ref)
          : or(
              sql`lower(${quoteRequests.quoteNumber}) = ${ref.toLowerCase()}`,
              digits
                ? sql`ltrim(regexp_replace(${quoteRequests.quoteNumber}, '\\D', '', 'g'), '0') = ${digits}`
                : sql`false`,
            ),
      ),
    )
    .limit(3)
    .execute();
  const exact = found.filter(
    (q) => q.id === ref || q.quoteNumber?.toLowerCase() === ref.toLowerCase(),
  );
  // "QT-000017", "17" or "quote 17"; never "ORD-000017", an order's.
  const byNumber = found.filter((q) =>
    samePrefix(ref, q.quoteNumber ?? '', QUOTE_WORDS),
  );
  const quote =
    exact.length === 1
      ? exact[0]
      : !isUuid(ref) && byNumber.length === 1
        ? byNumber[0]
        : null;
  if (!quote) {
    return {
      error: `No quote "${ref.slice(0, 60)}" in this store${found.length > 1 ? ' (that number matches more than one: use the full number)' : ''}. Look quotes up with get_quotes.`,
    };
  }
  return {
    ...quote,
    currency: (quote.currency || 'NGN').toUpperCase(),
    totalMinor: Number(quote.totalMinor ?? 0),
    subtotalMinor: Number(quote.subtotalMinor ?? 0),
    discountMinor: Number(quote.discountMinor ?? 0),
    shippingMinor: Number(quote.shippingMinor ?? 0),
  };
}

type QuoteItem = {
  id: string;
  variantId: string | null;
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number | null;
};

async function quoteItems(database: db, quoteId: string): Promise<QuoteItem[]> {
  const rows = await database
    .select({
      id: quoteRequestItems.id,
      variantId: quoteRequestItems.variantId,
      productId: quoteRequestItems.productId,
      name: quoteRequestItems.nameSnapshot,
      quantity: quoteRequestItems.quantity,
      unitPrice: quoteRequestItems.unitPriceMinor,
    })
    .from(quoteRequestItems)
    .where(
      and(
        eq(quoteRequestItems.quoteRequestId, quoteId),
        isNull(quoteRequestItems.deletedAt),
      ),
    )
    .orderBy(quoteRequestItems.position)
    .execute();
  return rows.map((r) => ({
    ...r,
    quantity: Number(r.quantity),
    unitPrice: r.unitPrice === null ? null : Number(r.unitPrice),
  }));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function matchItem(
  rows: QuoteItem[],
  name: string | null,
  by?: (r: QuoteItem) => boolean,
): { row: QuoteItem } | { ambiguous: QuoteItem[] } | null {
  if (by) {
    const hits = rows.filter(by);
    if (hits.length === 1) return { row: hits[0] };
    if (hits.length > 1) return { ambiguous: hits };
  }
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  const exact = rows.filter((r) => norm(r.name) === n);
  if (exact.length === 1) return { row: exact[0] };
  const near = rows.filter(
    (r) => norm(r.name).includes(n) || n.includes(norm(r.name)),
  );
  if (near.length === 1) return { row: near[0] };
  if (near.length > 1) return { ambiguous: near };
  return null;
}

const each = (qty: number, price: number | null, currency: string) =>
  price === null
    ? `${qty} × no price yet`
    : `${qty} × ${money(price, currency)}`;

const quoteLabel = (q: QuoteRow) => q.quoteNumber ?? 'This quote';

type ItemChange =
  | {
      op: 'add';
      variantId: string | null;
      name: string;
      quantity: number;
      unitPrice: number;
      priceGiven: number | null;
    }
  | {
      op: 'set';
      itemId: string;
      name: string;
      beforeQty: number;
      beforePrice: number | null;
      quantity: number;
      unitPrice: number | null;
    }
  | {
      op: 'remove';
      itemId: string;
      variantId: string | null;
      name: string;
      beforeQty: number;
      beforePrice: number | null;
    };

type Pricing = {
  discountMinor: number;
  discountPercent: number;
  shippingMinor: number;
};

type EditQuoteParams = {
  quoteId: string;
  quoteNumber: string;
  currency: string;
  totalBefore: number;
  items: ItemChange[];
  /** What changes in the quote's own pricing, and what it was. */
  pricing: { before: Pricing; after: Partial<Pricing> } | null;
};

/**
 * Changes to a quote before it becomes an order: its lines (add a product
 * or a one-off line, change a quantity or price, take one off), its
 * discount and its delivery fee. Runs through the quote page's own edits
 * (QuoteService: addItems, addCustomItem, updateItems, removeItems,
 * updateQuotePricing). Undo puts the lines and pricing back, while nothing
 * else changed the quote since.
 */
@Injectable()
export class EditQuoteAction implements ActionKind {
  readonly kind = 'edit_quote';
  readonly entity = 'quote';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_edit_quote;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly quotes: QuoteService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const quote = await findQuote(this.db, scope, args.quote ?? args.quoteId);
    if ('error' in quote) return quote;
    const label = quoteLabel(quote);
    if (quote.convertedOrderId || quote.status === 'converted') {
      return {
        error: `${label} is already an order, so it doesn't change any more. Change the order instead.`,
      };
    }
    if (quote.status === 'archived') {
      return { error: `${label} is archived. Restore it on its page first.` };
    }
    const currency = quote.currency;
    const items = await quoteItems(this.db, quote.id);
    const onQuote = () => items.map((i) => i.name).join(', ') || 'nothing yet';
    const whole = (n: number) => Number.isInteger(n);

    const changes: ItemChange[] = [];
    const toAdd: {
      variantId?: string;
      productId?: string;
      variant?: string;
      quantity: number;
      price?: number;
    }[] = [];
    const itemsArg = Array.isArray(args.items) ? args.items : [];
    // A one-off line named among the items is handled as one.
    const extraCustom: Record<string, unknown>[] = [];
    for (const raw of itemsArg) {
      const i = (raw ?? {}) as Record<string, unknown>;
      const variantId = isUuid(i.variantId) ? String(i.variantId) : null;
      const productId = isUuid(i.productId) ? String(i.productId) : null;
      const name =
        typeof i.line === 'string'
          ? i.line
          : typeof i.name === 'string'
            ? i.name
            : null;
      const quantity = numberArg(i.quantity);
      const price = numberArg(i.price ?? i.unitPrice);
      if (
        quantity !== undefined &&
        (!Number.isInteger(quantity) || quantity < 0)
      ) {
        return {
          error: 'Quantities must be whole numbers (0 takes the line off).',
        };
      }
      if (price !== undefined && (!(price > 0) || !whole(price))) {
        return {
          error: 'Quote prices are whole amounts above 0 (no kobo/pence).',
        };
      }
      const hit = matchItem(
        items.filter((x) => x.variantId),
        name,
        variantId
          ? (r) => r.variantId === variantId
          : productId
            ? (r) => r.productId === productId
            : undefined,
      );
      if (hit && 'ambiguous' in hit) {
        return {
          error: `More than one line on ${label} matches: ${hit.ambiguous.map((r) => r.name).join(', ')}. Say which.`,
        };
      }
      if (hit) {
        const row = hit.row;
        if (changes.some((c) => c.op !== 'add' && c.itemId === row.id)) {
          return { error: `${row.name} is named twice: one change per line.` };
        }
        if (quantity === 0) {
          changes.push({
            op: 'remove',
            itemId: row.id,
            variantId: row.variantId,
            name: row.name,
            beforeQty: row.quantity,
            beforePrice: row.unitPrice,
          });
          continue;
        }
        const nextQty = quantity ?? row.quantity;
        const nextPrice = price ?? row.unitPrice;
        if (nextQty === row.quantity && nextPrice === row.unitPrice) continue;
        changes.push({
          op: 'set',
          itemId: row.id,
          name: row.name,
          beforeQty: row.quantity,
          beforePrice: row.unitPrice,
          quantity: nextQty,
          unitPrice: nextPrice,
        });
        continue;
      }
      if (!variantId && !productId) {
        const oneOff = name
          ? matchItem(
              items.filter((x) => !x.variantId),
              name,
            )
          : null;
        if (oneOff && 'row' in oneOff) {
          extraCustom.push({ name: oneOff.row.name, quantity, price });
          continue;
        }
        return {
          error: `No line "${String(name ?? '').slice(0, 60)}" on ${label} (it has: ${onQuote()}). To add a product, look it up with get_products and pass its variantId.`,
        };
      }
      if (quantity === 0) {
        return {
          error: `That product isn't on ${label}, so there's nothing to take off. It has: ${onQuote()}.`,
        };
      }
      toAdd.push({
        ...(variantId ? { variantId } : { productId: productId! }),
        ...(typeof i.variant === 'string' ? { variant: i.variant } : {}),
        quantity: quantity ?? 1,
        ...(price !== undefined ? { price } : {}),
      });
    }
    if (toAdd.length) {
      const resolved = await resolveLines(this.db, scope, toAdd, [], null);
      if ('error' in resolved) return resolved;
      for (const l of resolved.lines as ProductLine[]) {
        const already = items.find((x) => x.variantId === l.variantId);
        if (already) {
          return {
            error: `${already.name} is already on ${label} (${already.quantity}). To change it, pass its new quantity.`,
          };
        }
        changes.push({
          op: 'add',
          variantId: l.variantId,
          name: l.variantLabel ? `${l.name} - ${l.variantLabel}` : l.name,
          quantity: l.quantity,
          unitPrice: l.priceGiven ?? Math.round(l.unitPrice),
          priceGiven: l.priceGiven,
        });
      }
    }

    // One-off lines, by name.
    const customArg = [
      ...(Array.isArray(args.customItems) ? args.customItems : []),
      ...extraCustom,
    ];
    for (const raw of customArg) {
      const c = (raw ?? {}) as Record<string, unknown>;
      const name =
        typeof c.name === 'string' ? c.name.trim().slice(0, 200) : '';
      const quantity = numberArg(c.quantity);
      const price = numberArg(c.price ?? c.unitPrice);
      if (!name) return { error: 'Each one-off line needs its name.' };
      if (
        quantity !== undefined &&
        (!Number.isInteger(quantity) || quantity < 0)
      ) {
        return {
          error: 'Quantities must be whole numbers (0 takes the line off).',
        };
      }
      if (price !== undefined && (!(price > 0) || !whole(price))) {
        return {
          error: 'Quote prices are whole amounts above 0 (no kobo/pence).',
        };
      }
      const hit = matchItem(
        items.filter((x) => !x.variantId),
        name,
      );
      if (quantity !== 0 && DELIVERY_WORDS.test(name)) {
        if (!hit && !price) continue;
        return {
          error:
            "Delivery goes in as the quote's delivery fee, not a one-off line: pass deliveryFee (and take an old delivery line off with quantity 0).",
        };
      }
      if (hit && 'ambiguous' in hit) {
        return {
          error: `More than one one-off line matches "${name}": ${hit.ambiguous.map((r) => r.name).join(', ')}.`,
        };
      }
      if (hit) {
        const row = hit.row;
        if (quantity === 0) {
          changes.push({
            op: 'remove',
            itemId: row.id,
            variantId: null,
            name: row.name,
            beforeQty: row.quantity,
            beforePrice: row.unitPrice,
          });
          continue;
        }
        const nextQty = quantity ?? row.quantity;
        const nextPrice = price ?? row.unitPrice;
        if (nextQty === row.quantity && nextPrice === row.unitPrice) continue;
        changes.push({
          op: 'set',
          itemId: row.id,
          name: row.name,
          beforeQty: row.quantity,
          beforePrice: row.unitPrice,
          quantity: nextQty,
          unitPrice: nextPrice,
        });
        continue;
      }
      if (quantity === 0) {
        return {
          error: `No one-off line "${name}" on ${label} (it has: ${onQuote()}).`,
        };
      }
      if (price === undefined) {
        return {
          error: `What's the price of "${name}"? Ask before adding it.`,
        };
      }
      changes.push({
        op: 'add',
        variantId: null,
        name,
        quantity: quantity ?? 1,
        unitPrice: price,
        priceGiven: price,
      });
    }

    const left =
      items.length -
      changes.filter((c) => c.op === 'remove').length +
      changes.filter((c) => c.op === 'add').length;
    if (left <= 0) {
      return {
        error: `That would leave ${label} with nothing on it. Archive it on its page instead.`,
      };
    }

    // The quote's own pricing: discount (percent or amount) and delivery.
    const before: Pricing = {
      discountMinor: quote.discountMinor,
      discountPercent: Number(quote.discountPercent ?? 0),
      shippingMinor: quote.shippingMinor,
    };
    const after: Partial<Pricing> = {};
    if (args.discount && typeof args.discount === 'object') {
      const d = args.discount as Record<string, unknown>;
      const percent = numberArg(d.percent);
      const amount = numberArg(d.amount);
      if (d.remove === true || percent === 0 || amount === 0) {
        if (before.discountMinor || before.discountPercent) {
          after.discountMinor = 0;
        }
      } else if (percent !== undefined) {
        if (!(percent > 0 && percent <= 100)) {
          return { error: 'A discount percentage is between 1 and 100.' };
        }
        if (percent !== before.discountPercent) after.discountPercent = percent;
      } else if (amount !== undefined) {
        if (!(amount > 0) || !whole(amount)) {
          return { error: 'A quote discount is a whole amount above 0.' };
        }
        if (amount !== before.discountMinor || before.discountPercent) {
          after.discountMinor = amount;
        }
      } else {
        return {
          error:
            'Pass the discount as percent (e.g. 10) or amount, or remove: true.',
        };
      }
    }
    const fee = numberArg(args.deliveryFee ?? args.fee);
    if (fee !== undefined) {
      if (!(fee >= 0) || !whole(fee)) {
        return { error: 'A quote delivery fee is a whole amount, 0 or more.' };
      }
      if (fee !== before.shippingMinor) after.shippingMinor = fee;
    }
    const pricingChanged = Object.keys(after).length > 0;

    if (!changes.length && !pricingChanged) {
      return {
        error: `Nothing to change on ${label}: pass items (new quantity or price, 0 to take one off), customItems, discount or deliveryFee, different from what it has (${onQuote()}).`,
      };
    }

    const href = `/sales/rfqs/${quote.id}`;
    const rows: PreviewRow[] = changes.map((c) => ({
      label: c.name,
      before: c.op === 'add' ? '—' : each(c.beforeQty, c.beforePrice, currency),
      after:
        c.op === 'remove'
          ? 'Taken off'
          : each(c.quantity, c.unitPrice, currency),
      href,
    }));
    const pct = (p: Pricing) =>
      p.discountPercent
        ? `${p.discountPercent}%`
        : p.discountMinor
          ? money(p.discountMinor, currency)
          : 'None';
    if ('discountMinor' in after || 'discountPercent' in after) {
      rows.push({
        label: 'Discount',
        before: pct(before),
        after: pct({
          discountMinor: after.discountMinor ?? 0,
          discountPercent: after.discountPercent ?? 0,
          shippingMinor: 0,
        }),
      });
    }
    if ('shippingMinor' in after) {
      rows.push({
        label: 'Delivery',
        before: before.shippingMinor
          ? money(before.shippingMinor, currency)
          : 'None',
        after: after.shippingMinor
          ? money(after.shippingMinor, currency)
          : 'None',
      });
    }

    const warnings: string[] = [];
    if (quote.sentAt) {
      warnings.push(
        `${label} was already sent: the customer has the old version until it's sent again.`,
      );
    }
    const stillUnpriced = items.filter(
      (i) =>
        i.unitPrice === null &&
        !changes.some(
          (c) =>
            c.op !== 'add' &&
            c.itemId === i.id &&
            (c.op === 'remove' || c.unitPrice !== null),
        ),
    );
    if (stillUnpriced.length) {
      warnings.push(
        `Still no price on ${stillUnpriced.map((i) => i.name).join(', ')}.`,
      );
    }

    return {
      title: `Change ${label}`,
      params: {
        quoteId: quote.id,
        quoteNumber: label,
        currency,
        totalBefore: quote.totalMinor,
        items: changes,
        pricing: pricingChanged ? { before, after } : null,
      } satisfies EditQuoteParams,
      preview: {
        summary: [
          quote.customerName,
          `${changes.length + (pricingChanged ? Object.keys(after).length : 0)} change${changes.length + Object.keys(after).length === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · '),
        rows,
        warnings,
      },
    };
  }

  private async recheck(
    p: EditQuoteParams,
    scope: { companyId: string; storeId: string },
    total: number,
  ) {
    const quote = await findQuote(this.db, scope, p.quoteId);
    if ('error' in quote) {
      throw new ActionRefused(`${p.quoteNumber} no longer exists.`);
    }
    if (quote.convertedOrderId || quote.status === 'converted') {
      throw new ActionRefused(`${p.quoteNumber} became an order since.`);
    }
    if (quote.totalMinor !== total) {
      throw new ActionRefused(
        `${p.quoteNumber} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }
    return quote;
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as EditQuoteParams;
    await this.recheck(p, scope, p.totalBefore);
    const companyId = scope.companyId;
    const user = actor.user;
    const ip = actor.ip;

    const sets = p.items.filter((c) => c.op === 'set');
    if (sets.length) {
      await this.quotes.updateItems(
        companyId,
        p.quoteId,
        sets.map((c) => ({
          itemId: c.itemId,
          ...(c.quantity !== c.beforeQty ? { quantity: c.quantity } : {}),
          ...(c.unitPrice !== c.beforePrice && c.unitPrice !== null
            ? { unitPriceMinor: c.unitPrice }
            : {}),
        })),
        user,
        ip,
      );
    }
    const removes = p.items.filter(
      (c): c is Extract<ItemChange, { op: 'remove' }> => c.op === 'remove',
    );
    // Kept whole, so undo can put them back exactly (removeItems deletes).
    const removedRows = removes.length
      ? await this.db
          .select()
          .from(quoteRequestItems)
          .where(
            and(
              eq(quoteRequestItems.quoteRequestId, p.quoteId),
              inArray(
                quoteRequestItems.id,
                removes.map((c) => c.itemId),
              ),
            ),
          )
          .execute()
      : [];
    if (removes.length) {
      await this.quotes.removeItems(
        companyId,
        p.quoteId,
        removes.map((c) => c.itemId),
        user,
        ip,
      );
    }
    const added = await this.addLines(
      companyId,
      p.quoteId,
      p.items.filter((c) => c.op === 'add'),
      actor,
    );
    if (p.pricing) {
      await this.quotes.updateQuotePricing(
        companyId,
        p.quoteId,
        p.pricing.after,
        user,
        ip,
      );
    }
    const after = await findQuote(this.db, scope, p.quoteId);
    return {
      quoteId: p.quoteId,
      added,
      removedRows,
      totalAfter: 'error' in after ? null : after.totalMinor,
    };
  }

  /** New lines: products at the given price (else the catalogue's), and
   * one-off lines. Returns their ids, for undo. */
  private async addLines(
    companyId: string,
    quoteId: string,
    adds: ItemChange[],
    actor: ActionActor,
  ) {
    const ids: string[] = [];
    const products = adds.filter(
      (c): c is Extract<ItemChange, { op: 'add' }> =>
        c.op === 'add' && !!c.variantId,
    );
    if (products.length) {
      const beforeIds = new Set(
        (await quoteItems(this.db, quoteId)).map((i) => i.id),
      );
      await this.quotes.addItems(
        companyId,
        quoteId,
        products.map((c) => ({ variantId: c.variantId, quantity: c.quantity })),
        actor.user,
        actor.ip,
      );
      const fresh = (await quoteItems(this.db, quoteId)).filter(
        (i) => !beforeIds.has(i.id),
      );
      ids.push(...fresh.map((i) => i.id));
      const priced = products
        .filter((c) => c.priceGiven !== null)
        .map((c) => ({
          itemId: fresh.find((i) => i.variantId === c.variantId)?.id,
          unitPriceMinor: c.priceGiven as number,
        }))
        .filter(
          (x): x is { itemId: string; unitPriceMinor: number } => !!x.itemId,
        );
      if (priced.length) {
        await this.quotes.updateItems(
          companyId,
          quoteId,
          priced,
          actor.user,
          actor.ip,
        );
      }
    }
    for (const c of adds) {
      if (c.op !== 'add' || c.variantId) continue;
      const row = (await this.quotes.addCustomItem(
        companyId,
        quoteId,
        { name: c.name, unitPrice: c.unitPrice, quantity: c.quantity },
        actor.user,
        actor.ip,
      )) as { id?: string } | undefined;
      if (row?.id) ids.push(row.id);
    }
    return ids;
  }

  async undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as EditQuoteParams;
    await this.recheck(p, scope, Number(result.totalAfter));
    const companyId = scope.companyId;
    const added = (result.added as string[] | undefined) ?? [];
    if (added.length) {
      await this.quotes.removeItems(
        companyId,
        p.quoteId,
        added,
        actor.user,
        actor.ip,
      );
    }
    const sets = p.items.filter(
      (c): c is Extract<ItemChange, { op: 'set' }> => c.op === 'set',
    );
    const back = sets
      .map((c) => ({
        itemId: c.itemId,
        ...(c.quantity !== c.beforeQty ? { quantity: c.beforeQty } : {}),
        ...(c.unitPrice !== c.beforePrice && c.beforePrice !== null
          ? { unitPriceMinor: c.beforePrice }
          : {}),
      }))
      .filter((x) => Object.keys(x).length > 1);
    if (back.length) {
      await this.quotes.updateItems(
        companyId,
        p.quoteId,
        back,
        actor.user,
        actor.ip,
      );
    }
    // Lines taken off come back exactly as they were: same id, place,
    // price (or none yet), tax and note. Then the quote's totals follow.
    const removedRows = (
      (result.removedRows as Record<string, unknown>[] | undefined) ?? []
    ).map((r) => {
      const row: Record<string, unknown> = { ...r };
      for (const k of ['createdAt', 'updatedAt', 'deletedAt']) {
        if (typeof row[k] === 'string') row[k] = new Date(row[k] as string);
      }
      return row;
    });
    if (removedRows.length) {
      await this.db
        .insert(quoteRequestItems)
        .values(removedRows as never)
        .onConflictDoNothing()
        .execute();
      // No pricing change: saving it works the quote's totals out again.
      await this.quotes.updateQuotePricing(
        companyId,
        p.quoteId,
        {},
        actor.user,
        actor.ip,
      );
    }
    if (p.pricing) {
      const b = p.pricing.before;
      const a = p.pricing.after;
      await this.quotes.updateQuotePricing(
        companyId,
        p.quoteId,
        {
          ...('discountMinor' in a || 'discountPercent' in a
            ? b.discountPercent
              ? { discountPercent: b.discountPercent }
              : { discountMinor: b.discountMinor }
            : {}),
          ...('shippingMinor' in a ? { shippingMinor: b.shippingMinor } : {}),
        },
        actor.user,
        actor.ip,
      );
    }
    return { restored: p.items.length + (p.pricing ? 1 : 0), skipped: 0 };
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type SendQuoteParams = {
  quoteId: string;
  quoteNumber: string;
  toEmail: string;
  message: string | null;
  totalBefore: number;
};

/**
 * Emails a quote to its customer, as the quote page's Send: the PDF, the
 * total and how long it's valid, from the store with replies to it. Runs
 * through QuoteSendService.sendToCustomer, which records when it went.
 * An email can't be taken back, so there's no undo.
 */
@Injectable()
export class SendQuoteAction implements ActionKind {
  readonly kind = 'send_quote';
  readonly entity = 'quote';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_send_quote;
  readonly undoable = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly quoteSend: QuoteSendService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const quote = await findQuote(this.db, scope, args.quote ?? args.quoteId);
    if ('error' in quote) return quote;
    const label = quoteLabel(quote);
    if (quote.convertedOrderId || quote.status === 'converted') {
      return {
        error: `${label} is already an order, so there's no quote to send.`,
      };
    }
    if (quote.status === 'archived') {
      return {
        error: `${label} is archived. Restore it on its page before sending.`,
      };
    }
    const items = await quoteItems(this.db, quote.id);
    if (!items.length) {
      return { error: `${label} has nothing on it yet. Add its items first.` };
    }
    const unpriced = items.filter((i) => i.unitPrice === null);
    if (unpriced.length) {
      return {
        error: `${label} has no price yet on ${unpriced.map((i) => i.name).join(', ')}. Price them first (propose_edit_quote), then send it.`,
      };
    }

    let email = typeof args.toEmail === 'string' ? args.toEmail.trim() : '';
    if (!email && quote.customerId) {
      const [c] = await this.db
        .select({ email: customers.billingEmail })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, scope.companyId),
            eq(customers.id, quote.customerId),
          ),
        )
        .limit(1)
        .execute();
      email = c?.email?.trim() ?? '';
    }
    if (!email) email = quote.customerEmail?.trim() ?? '';
    if (!email) {
      return {
        error: `${label} has no email address to go to. Ask for the customer's email.`,
      };
    }
    if (!EMAIL.test(email)) {
      return {
        error: `"${email.slice(0, 80)}" doesn't look like an email address.`,
      };
    }
    const message =
      typeof args.message === 'string' && args.message.trim()
        ? args.message.trim().slice(0, 2000)
        : null;

    const currency = quote.currency;
    const rows: PreviewRow[] = [
      {
        label: 'To',
        before: '—',
        after: [quote.customerName, email].filter(Boolean).join(' · '),
        href: `/sales/rfqs/${quote.id}`,
      },
      {
        label: 'Total',
        before: '—',
        after: `${money(quote.totalMinor, currency)} · ${items.length} line${items.length === 1 ? '' : 's'}`,
      },
    ];
    if (quote.expiresAt) {
      rows.push({
        label: 'Valid until',
        before: '—',
        after: quote.expiresAt.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
      });
    }
    if (message) rows.push({ label: 'Message', before: '—', after: message });

    const warnings = ["An email can't be unsent."];
    if (quote.sentAt) {
      warnings.unshift(
        `${label} was sent on ${quote.sentAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: this sends it again.`,
      );
    }

    return {
      title: `Send ${label}${quote.customerName ? ` to ${quote.customerName}` : ''}`,
      params: {
        quoteId: quote.id,
        quoteNumber: label,
        toEmail: email,
        message,
        totalBefore: quote.totalMinor,
      } satisfies SendQuoteParams,
      preview: { summary: 'By email, with the quote as a PDF', rows, warnings },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as SendQuoteParams;
    const quote = await findQuote(this.db, scope, p.quoteId);
    if ('error' in quote) {
      throw new ActionRefused(`${p.quoteNumber} no longer exists.`);
    }
    if (quote.totalMinor !== p.totalBefore) {
      throw new ActionRefused(
        `${p.quoteNumber} changed since this card was made, so it wasn't sent. Ask again for a fresh card.`,
      );
    }
    await this.quoteSend.sendToCustomer(
      scope.companyId,
      p.quoteId,
      { toEmail: p.toEmail, ...(p.message ? { message: p.message } : {}) },
      actor.user,
      actor.ip,
    );
    return { quoteId: p.quoteId };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused("A sent quote can't be unsent.");
  }
}
