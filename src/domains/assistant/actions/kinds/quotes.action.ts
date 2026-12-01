import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  quoteRequestItems,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { DealQuotesService } from 'src/domains/pipeline/deal-quotes.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { pickLocation } from './locations';
import { samePrefix } from './orders-shared';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  isUuid,
  money,
} from '../action.types';
import {
  Line,
  OrderCustomer,
  customerForOrder,
  defaultFulfilmentModel,
  lineRows,
  resolveLines,
  shortLines,
} from './order-lines-shared';

type QuoteParams = {
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  lines: Line[];
  currency: string;
};

/**
 * A quote for a customer: the items and quantities, and one-off lines.
 * Made as the New quote page makes it (QuoteService.create with the
 * admin's meta): status New, prices from the catalogue, to be priced,
 * sent or converted from its page. The customer doesn't need an email;
 * one is asked for only when the quote is emailed. Undo removes the quote
 * again while it's still New.
 */
@Injectable()
export class CreateQuoteAction implements ActionKind {
  readonly kind = 'create_quote';
  readonly entity = 'quote';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_create_quote;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly quotes: QuoteService,
    private readonly products: ProductsService,
    private readonly dealQuotes: DealQuotesService,
    private readonly deals: DealsService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    if (!isUuid(args.customerId)) {
      return {
        error: args.customerId
          ? `"${String(args.customerId).slice(0, 60)}" isn't a customer id. Look the customer up with find_customers (or add them first); never make one up.`
          : 'Who is the quote for? Look the customer up with find_customers and pass their customerId (add them first if they are new).',
      };
    }
    const customer = await customerForOrder(
      this.db,
      scope,
      String(args.customerId),
    );
    if (!customer) return { error: "That customer isn't in this store." };
    const email = customer.billingEmail?.trim() || null;

    const resolved = await resolveLines(
      this.db,
      scope,
      args.items,
      args.customItems,
      null,
    );
    if ('error' in resolved) return resolved;
    // The quote page takes a one-off line's price in whole units.
    const fractional = resolved.lines.find(
      (l) => l.kind === 'custom' && !Number.isInteger(l.unitPrice),
    );
    if (fractional) {
      return {
        error: `${fractional.name}: a one-off line on a quote takes a whole-number price.`,
      };
    }

    const currency = await this.products.getStoreCurrency(scope.storeId);
    const { rows, subtotal } = lineRows(resolved.lines, currency);
    return {
      title: `New quote for ${customer.displayName}`,
      params: {
        customerId: customer.id,
        customerName: customer.displayName,
        customerEmail: email,
        lines: resolved.lines,
        currency,
      } satisfies QuoteParams,
      preview: {
        summary: `${money(subtotal, currency)} at list prices${email ? ` · to ${email}` : ''}`,
        rows: [
          { label: 'Customer', before: '—', after: customer.displayName },
          ...rows,
        ],
        warnings: [
          'It starts as New: price, send or convert it from its page. Nothing is emailed yet.',
        ],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as QuoteParams;
    const quote = await this.quotes.create(
      scope.companyId,
      {
        storeId: scope.storeId,
        customerId: p.customerId,
        customerEmail: p.customerEmail,
        customerName: p.customerName,
        meta: { isAdmin: true },
        items: p.lines.map((l) =>
          l.kind === 'product'
            ? {
                variantId: l.variantId,
                productId: l.productId,
                name: l.name,
                ...(l.variantLabel ? { variantLabel: l.variantLabel } : {}),
                quantity: l.quantity,
              }
            : { name: l.name, quantity: l.quantity, unitPrice: l.unitPrice },
        ),
      },
      actor.user,
      actor.ip,
    );
    const q = quote as { id: string; quoteNumber?: string | null };
    // Onto a deal, as a quote made on the Quotes page is.
    const linked = await this.dealQuotes.connectNewQuote(
      actor.user,
      q.id,
      actor.user,
      actor.ip,
    );
    const made = q.quoteNumber ?? 'the quote';
    return {
      quoteId: q.id,
      quoteNumber: q.quoteNumber ?? null,
      dealId: linked?.dealId ?? null,
      // Undo takes a deal opened for this quote off the board with it.
      openedDealId: linked?.opened ? linked.dealId : null,
      notice: linked
        ? `Made ${made} and ${linked.opened ? 'opened a deal for it' : "added it to the customer's open deal"}: open it to price and send it.`
        : `Made ${made}: open it to price and send it.`,
    };
  }

  async undo(
    _params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const quoteId = String(result.quoteId ?? '');
    const [q] = await this.db
      .select({
        status: quoteRequests.status,
        quoteNumber: quoteRequests.quoteNumber,
        convertedOrderId: quoteRequests.convertedOrderId,
      })
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, scope.companyId),
          eq(quoteRequests.id, quoteId),
          isNull(quoteRequests.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!q) throw new ActionRefused('That quote no longer exists.');
    if (q.status !== 'new' || q.convertedOrderId) {
      throw new ActionRefused(
        `${q.quoteNumber ?? 'The quote'} has moved on since, so it stays.`,
      );
    }
    await this.quotes.remove(scope.companyId, quoteId, actor.user, actor.ip);
    // The deal opened for it goes too, archived (restorable), so the
    // board isn't left with an empty one. A deal it only joined stays.
    const openedDealId =
      typeof result.openedDealId === 'string' ? result.openedDealId : null;
    if (openedDealId) {
      try {
        await this.deals.applyArchive(
          actor.user,
          openedDealId,
          undefined,
          actor.user,
          actor.ip,
        );
      } catch {
        // Gone or out of reach since: the quote is undone all the same.
      }
    }
    return { restored: 1, skipped: 0 };
  }
}

type ConvertParams = {
  quoteId: string;
  quoteNumber: string;
  customerId: string | null;
  locationId: string;
  locationName: string;
  currency: string;
  fulfillmentModel: 'stock_first' | 'payment_first';
  channel: string;
  shippingAddress: OrderCustomer['shippingAddress'];
  billingAddress: OrderCustomer['billingAddress'];
};

/**
 * Turns a quote into an order: the quote page's "Convert to order", with
 * its defaults (the store's currency, Stock First, Payment First on
 * Enterprise; the customer's saved addresses) and the location it's
 * fulfilled from. Runs through QuoteService.convertToManualOrder, which
 * links the two. Not undone here: the order is cancelled on its page.
 */
@Injectable()
export class ConvertQuoteAction implements ActionKind {
  readonly kind = 'convert_quote';
  readonly entity = 'quote';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_convert_quote;
  readonly undoable = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly quotes: QuoteService,
    private readonly products: ProductsService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const ref = String(args.quote ?? args.quoteId ?? '').trim();
    if (!ref)
      return {
        error:
          'Which quote? Pass quote: its number or id (get_quotes lists them).',
      };
    const digits = ref.replace(/\D/g, '').replace(/^0+/, '');
    const found = await this.db
      .select({
        id: quoteRequests.id,
        quoteNumber: quoteRequests.quoteNumber,
        status: quoteRequests.status,
        customerId: quoteRequests.customerId,
        customerName: quoteRequests.customerName,
        convertedOrderId: quoteRequests.convertedOrderId,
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
    const byNumber = found.filter((q) =>
      samePrefix(ref, q.quoteNumber ?? '', ['quote', 'quotes', 'rfq', 'no']),
    );
    const quote =
      exact.length === 1
        ? exact[0]
        : !isUuid(ref) && byNumber.length === 1
          ? byNumber[0]
          : null;
    if (!quote) {
      return {
        error: `No quote "${ref}" in this store${found.length > 1 ? ' (that number matches more than one: use the full number)' : ''}. Look quotes up with get_quotes.`,
      };
    }
    const label = quote.quoteNumber ?? 'This quote';
    if (quote.convertedOrderId) {
      return { error: `${label} is already an order.` };
    }

    const location = await pickLocation(
      this.db,
      this.locationAccess,
      args.locationId,
      scope,
    );
    if ('error' in location) {
      return {
        error: location.error.replace(
          'change stock at their own locations',
          'make orders from their own locations',
        ),
      };
    }

    // The quote's lines, for the card and the stock check.
    const items = await this.db
      .select({
        variantId: quoteRequestItems.variantId,
        name: quoteRequestItems.nameSnapshot,
        quantity: quoteRequestItems.quantity,
        unitPriceMinor: quoteRequestItems.unitPriceMinor,
      })
      .from(quoteRequestItems)
      .where(
        and(
          eq(quoteRequestItems.quoteRequestId, quote.id),
          isNull(quoteRequestItems.deletedAt),
        ),
      )
      .execute();
    if (!items.length) return { error: `${label} has no items yet.` };

    const fulfillmentModel = await defaultFulfilmentModel(
      this.db,
      scope.companyId,
    );
    const currency = await this.products.getStoreCurrency(scope.storeId);
    const productItems = items.filter((i) => i.variantId);
    const stock = productItems.length
      ? await resolveLines(
          this.db,
          scope,
          productItems.map((i) => ({
            variantId: i.variantId,
            quantity: i.quantity,
          })),
          [],
          location.id,
        )
      : { lines: [] as Line[] };
    const short = 'error' in stock ? [] : shortLines(stock.lines);
    if (fulfillmentModel === 'stock_first' && short.length) {
      return {
        error: `Not enough stock at ${location.name} for ${label}: ${short
          .map((l) => `${l.name} (${l.sellable} free, ${l.quantity} wanted)`)
          .join(', ')}. Ask whether to send it from another location.`,
      };
    }

    const customer = quote.customerId
      ? await customerForOrder(this.db, scope, quote.customerId)
      : null;
    const priced = items.every((i) => i.unitPriceMinor !== null);
    // unitPriceMinor holds whole currency units, not kobo: a naming
    // leftover (see quote.service.ts, where it's written).
    const total = items.reduce(
      (s, i) => s + (i.unitPriceMinor ?? 0) * i.quantity,
      0,
    );

    return {
      title: `Turn ${label} into an order`,
      params: {
        quoteId: quote.id,
        quoteNumber: label,
        customerId: quote.customerId,
        locationId: location.id,
        locationName: location.name,
        currency,
        fulfillmentModel,
        channel: 'manual',
        shippingAddress: customer?.shippingAddress ?? null,
        billingAddress: customer?.billingAddress ?? null,
      } satisfies ConvertParams,
      preview: {
        summary: `${quote.customerName ?? customer?.displayName ?? 'No customer'} · from ${location.name}${priced ? ` · ${money(total, currency)}` : ''}`,
        rows: items.map((i) => ({
          href: `/sales/rfqs/${quote.id}`,
          label: i.name,
          before: '—',
          after: `${i.quantity}${i.unitPriceMinor !== null ? ` × ${money(i.unitPriceMinor, currency)}` : ''}`,
        })),
        warnings: [
          ...(priced
            ? []
            : [
                'Some lines have no price yet: the order takes the catalogue price for those.',
              ]),
          ...(fulfillmentModel === 'payment_first' && short.length
            ? [
                `Short at ${location.name} for now: ${short.map((l) => l.name).join(', ')}.`,
              ]
            : []),
          'Converting can’t be undone here: cancel the order on its page if needed.',
        ],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as ConvertParams;
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      p.locationId,
    );
    const res = await this.quotes.convertToManualOrder(
      scope.companyId,
      p.quoteId,
      {
        originInventoryLocationId: p.locationId,
        currency: p.currency,
        fulfillmentModel: p.fulfillmentModel,
        channel: p.channel as never,
        shippingAddress: p.shippingAddress,
        billingAddress: p.billingAddress,
        customerId: p.customerId,
      },
      actor.user,
      actor.ip,
    );
    return {
      orderId: res.orderId,
      notice: `${p.quoteNumber} is now an order: open it from the quote to record a payment or send it out.`,
    };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused(
      'Converting a quote can’t be undone here: cancel the order on its page.',
    );
  }
}
