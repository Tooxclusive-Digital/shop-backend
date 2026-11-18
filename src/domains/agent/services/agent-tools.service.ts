import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers as customersTable,
  inventoryItems,
  orderItems,
  orders,
} from 'src/infrastructure/drizzle/schema';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { CategoriesService } from 'src/domains/catalog/services/categories.service';
import {
  mapProductsListToStorefront,
  mapProductToDetailResponse,
} from 'src/domains/catalog/mappers/product.mapper';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import { PickupService } from 'src/domains/fulfillment/pickup/pickup.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { customerPaymentMethodLabel } from 'src/domains/billing/payment/payment-method-label';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { CustomersService } from 'src/domains/customers/customers.service';
import {
  AgentCartService,
  cartSummary,
  type ChatCartChange,
  type ChatCartLine,
  type ChatCartScope,
} from './agent-cart.service';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';
import { money } from '../money';
import { AgentSettingsService } from './agent-settings.service';
import { handoverKindOf } from '../agent-tool-schemas';
import { stateFor } from '../nigeria-places';

/**
 * Who the agent is talking to, from the signed conversation context: never
 * from the model's arguments.
 */
export type AgentToolScope = ChatCartScope;

const MAX_CHECKOUT_ITEMS = 10;
/** Where a checkout link goes in a Try reply; no cart is made in Try. */
export const TRY_CHECKOUT_LINK = '[checkout link]';
const MAX_VARIANTS_SHOWN = 30;
const DESCRIPTION_CHARS = 600;
// In search results: a line about each product, and its options one by one
// when there are few enough to list.
const ABOUT_CHARS = 160;
const SEARCH_VARIANTS_SHOWN = 12;

type Detail = ReturnType<typeof mapProductToDetailResponse>;
type Variation = Detail['variations'][number];

/**
 * Runs the sales agent's tools. Everything here is what the shop already
 * shows customers on its website, said in a chat: prices in the store's
 * currency, stock as in stock or not (never counts), links on the shop's
 * own domain. The only personal data is the context's own customer's
 * orders.
 */
@Injectable()
export class AgentToolsService {
  private readonly logger = new Logger(AgentToolsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly products: ProductsService,
    private readonly bundles: BundleAvailabilityService,
    private readonly categories: CategoriesService,
    private readonly shipping: ShippingOptionsService,
    private readonly pickup: PickupService,
    private readonly stores: StoresService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly storefrontConfig: StorefrontConfigService,
    private readonly customers: CustomersService,
    private readonly chatCart: AgentCartService,
    private readonly inventory: InventoryAvailabilityService,
    private readonly settings: AgentSettingsService,
  ) {}

  async runTool(
    name: string,
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ): Promise<unknown> {
    try {
      switch (name) {
        case 'search_products':
          return await this.searchProducts(args, scope);
        case 'browse_collection':
          return await this.browseCollection(args, scope);
        case 'get_product':
          return await this.getProduct(args, scope);
        case 'check_availability':
          return await this.checkAvailability(args, scope);
        case 'get_delivery_options':
          return await this.deliveryOptions(args, scope);
        case 'get_pickup_points':
          return await this.pickupPoints(args, scope);
        case 'get_store_info':
          return await this.storeInfo(scope);
        case 'get_my_orders':
          return await this.myOrders(args, scope);
        case 'get_order_status':
          return await this.orderStatus(args, scope);
        case 'update_cart':
          return await this.updateCart(args, scope);
        case 'make_checkout_link':
          return await this.checkoutLink(args, scope);
        case 'hand_over':
          return {
            handedOver: true,
            reason: text(args.reason, 300) || 'The customer needs a person.',
            kind: handoverKindOf(args.kind),
          };
        default:
          return { error: `Unknown tool: ${name}` };
      }
    } catch (err) {
      // A tool's error goes back to the model as data, so it can tell the
      // customer, not the stack: nothing internal is in it.
      if (err instanceof HttpException) {
        return { error: err.message };
      }
      this.logger.error(`Agent tool ${name} failed`, err as Error);
      return { error: "That couldn't be looked up just now." };
    }
  }

  // ── Products ─────────────────────────────────────────────────────────

  private async searchProducts(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const query = text(args.query, 100);
    const maxPrice = Number(args.maxPrice);
    const under = Number.isFinite(maxPrice) && maxPrice > 0 ? maxPrice : null;
    // No words and no ceiling: what the shop sells, for "what do you sell?".
    const limit = clamp(args.limit, 1, 10, 5);
    // With a price ceiling, look wider and keep what fits under it. Words
    // that match nothing under it ("living room") fall back to the shop's
    // products under it.
    const found = await this.listCards(scope, query, under ? 40 : limit);
    let products = (
      under ? found.filter((p) => p.amount <= under) : found
    ).slice(0, limit);
    const widened = !!(under && query && !products.length);
    if (widened) {
      products = (await this.listCards(scope, '', 40))
        .filter((p) => p.amount <= under)
        .slice(0, limit);
    }
    const cards = products.map(({ amount: _amount, ...card }) => card);
    return cards.length
      ? {
          products: cards,
          ...(widened
            ? {
                note: `Nothing matched "${query}" under that price; these are the shop's products under it.`,
              }
            : {}),
        }
      : {
          products: [],
          note: under
            ? `Nothing${query ? ` matching "${query}"` : ''} under ${money(under, await this.products.getStoreCurrency(scope.storeId))}.`
            : query
              ? `Nothing in the shop matches "${query}".`
              : 'The shop has no products on its website yet.',
        };
  }

  private async browseCollection(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const all = (await this.categories.getCategoriesWithLimit(
      scope.companyId,
      scope.storeId,
    )) as Array<{ name: string; slug: string }>;
    const collections = all.map((c) => ({ name: c.name, slug: c.slug }));
    // A shop without collections still sells things: search for what was
    // asked ("sofas"), or list the shop, so the answer isn't "we have none".
    if (!collections.length) {
      const asked = text(args.collection, 100);
      const products = (
        await this.listCards(scope, asked, clamp(args.limit, 1, 10, 6))
      ).map(({ amount: _amount, ...card }) => card);
      return {
        collections: [],
        products,
        note: asked
          ? `The shop has no collections; these are the products matching "${asked}".`
          : 'The shop has no collections; these are some of its products.',
      };
    }

    const wanted = text(args.collection, 100).toLowerCase();
    const match = wanted
      ? (collections.find((c) => c.slug.toLowerCase() === wanted) ??
        collections.find((c) => c.name.toLowerCase() === wanted) ??
        collections.find((c) => c.name.toLowerCase().includes(wanted)))
      : undefined;
    if (!match) {
      return {
        collections,
        ...(wanted ? { note: `No collection called "${wanted}".` } : {}),
      };
    }

    const result = await this.products.listCollectionProductsByCategorySlug(
      scope.companyId,
      scope.storeId,
      match.slug,
      { limit: clamp(args.limit, 1, 10, 6), offset: 0 },
    );
    const rows = (result?.products ?? []) as Array<{ slug: string }>;
    // The collection listing's shape differs from search's; reading each
    // product through search's path keeps prices and stock identical.
    const [currency, base] = await Promise.all([
      this.products.getStoreCurrency(scope.storeId),
      this.storeUrl(scope),
    ]);
    const products = (
      await Promise.all(
        rows.map((row) => this.loadDetail(scope, row.slug).catch(() => null)),
      )
    )
      .filter((d): d is Detail => !!d)
      .map((d) => cardFromDetail(d, currency, base));
    return { collection: match.name, products };
  }

  private async getProduct(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const detail = await this.findProduct(scope, text(args.product, 200));
    if (!detail) return notFound(args.product);
    const [currency, base] = await Promise.all([
      this.products.getStoreCurrency(scope.storeId),
      this.storeUrl(scope),
    ]);

    const variants =
      detail.type === 'variable'
        ? detail.variations.slice(0, MAX_VARIANTS_SHOWN).map((v) => ({
            id: v.id,
            option: optionLabel(v),
            ...prices(v.price, v.regular_price, v.on_sale, currency),
            inStock: v.stock_status === 'instock',
          }))
        : undefined;

    return {
      ...cardFromDetail(detail, currency, base),
      description: plain(detail.description, DESCRIPTION_CHARS),
      ...(variants ? { variants } : {}),
      ...(detail.bundle_components?.length
        ? {
            bundleOf: detail.bundle_components.map(
              (c) => `${c.quantity} × ${c.name}`,
            ),
          }
        : {}),
    };
  }

  private async checkAvailability(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const detail = await this.findProduct(scope, text(args.product, 200));
    if (!detail) return notFound(args.product);

    // A product without options has nothing to choose, whatever was asked.
    const wanted = detail.type === 'variable' ? text(args.option, 100) : '';
    const active = detail.variations;
    const chosen = wanted ? pickVariant(active, wanted) : null;
    if (wanted && !chosen) {
      return {
        product: detail.name,
        error: `"${wanted}" isn't one of its options.`,
        options: active.map(optionLabel),
      };
    }
    const variants = chosen ? [chosen] : active;
    const inStock = chosen
      ? chosen.stock_status === 'instock'
      : detail.stock_status === 'instock';

    return {
      product: detail.name,
      ...(chosen ? { option: optionLabel(chosen) } : {}),
      inStockOnline: inStock,
      pickupAt: await this.pickupPointsHolding(
        scope,
        variants.map((v) => v.id),
      ),
      ...(!chosen && detail.type === 'variable'
        ? {
            optionsInStock: active
              .filter((v) => v.stock_status === 'instock')
              .map(optionLabel),
          }
        : {}),
    };
  }

  // ── Delivery ─────────────────────────────────────────────────────────

  private async deliveryOptions(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const asked = text(args.state, 80);
    if (!asked) return { error: 'Which state?' };
    const state = stateFor(asked);
    const [options, currency] = await Promise.all([
      this.shipping.listForState(scope.companyId, scope.storeId, state),
      this.products.getStoreCurrency(scope.storeId),
    ]);
    if (!options.length) {
      return {
        state,
        options: [],
        note: `No delivery option covers ${state}.`,
      };
    }
    return {
      state,
      options: options.map((o) => ({
        name: o.name,
        fee:
          o.pricingMode === 'weight'
            ? 'Priced by weight at checkout'
            : Number(o.price) > 0
              ? money(o.price, currency)
              : 'Free',
        ...(o.freeShippingThreshold != null
          ? { freeDelivery: freeFrom(o.freeShippingThreshold, currency) }
          : {}),
      })),
    };
  }

  private async pickupPoints(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const state = text(args.state, 80) || undefined;
    const rows = await this.pickup.listStorefront(
      scope.companyId,
      scope.storeId,
      state,
    );
    return {
      pickupPoints: rows.map((p) => ({
        name: p.name,
        address: [p.address1, p.address2].filter(Boolean).join(', '),
        state: p.state,
        ...(p.instructions ? { instructions: p.instructions } : {}),
      })),
      ...(rows.length
        ? {}
        : {
            note: state
              ? `No pickup point in ${state}.`
              : 'The shop has no pickup points.',
          }),
    };
  }

  // ── The shop ─────────────────────────────────────────────────────────

  private async storeInfo(scope: AgentToolScope) {
    const [store, website, methods, footer, agent, currency, delivery, pickup] =
      await Promise.all([
        this.stores.getStoreById(scope.companyId, scope.storeId),
        this.storeUrl(scope),
        this.paymentMethods.getCheckoutMethods(scope.companyId, scope.storeId),
        this.footer(scope.storeId),
        this.settings.get(scope.companyId, scope.storeId),
        this.products.getStoreCurrency(scope.storeId),
        this.shipping.listForState(scope.companyId, scope.storeId),
        this.pickup.listStorefront(scope.companyId, scope.storeId),
      ]);

    const contactLines = Array.isArray(footer?.contacts?.lines)
      ? (footer.contacts.lines as unknown[])
          .filter((l): l is string => typeof l === 'string' && !!l.trim())
          .slice(0, 6)
      : [];
    const social = Array.isArray(footer?.social)
      ? (footer.social as Array<{ platform?: string; href?: string }>)
          .filter((s) => s?.platform && s?.href)
          .map((s) => ({ platform: s.platform!, link: s.href! }))
      : [];

    return {
      name: store?.name ?? null,
      website,
      currency,
      ...(store?.storeEmail ? { email: store.storeEmail } : {}),
      ...(contactLines.length ? { contact: contactLines } : {}),
      ...(social.length ? { social } : {}),
      payment: methods.methods.map((m: any) => {
        if (m.method === 'bank_transfer') {
          return {
            method: 'Bank transfer',
            ...(m.bankDetails
              ? {
                  bank: m.bankDetails.bankName,
                  accountName: m.bankDetails.accountName,
                  accountNumber: m.bankDetails.accountNumber,
                  ...(m.bankDetails.instructions
                    ? { instructions: m.bankDetails.instructions }
                    : {}),
                }
              : {}),
          };
        }
        if (m.method === 'cash') return { method: 'Cash', note: m.note };
        if (m.method === 'whatsapp') return { method: 'Order on WhatsApp' };
        return { method: `${customerPaymentMethodLabel(m.method)} online` };
      }),
      // Every delivery option, for questions before a state is named.
      ...(delivery.length
        ? {
            delivery: delivery.slice(0, 12).map((o) => ({
              name: o.name,
              covers:
                Array.isArray(o.states) && o.states.length
                  ? (o.states as string[]).join(', ')
                  : 'Anywhere it delivers',
              fee:
                o.pricingMode === 'weight'
                  ? 'Priced by weight at checkout'
                  : Number(o.price) > 0
                    ? money(o.price, currency)
                    : 'Free',
              ...(o.freeShippingThreshold != null
                ? { freeDelivery: freeFrom(o.freeShippingThreshold, currency) }
                : {}),
            })),
          }
        : {}),
      // Where customers can collect, for "where are you?" and pickup.
      ...(pickup.length
        ? {
            pickupPoints: pickup.slice(0, 6).map((p) => ({
              name: p.name,
              address: [p.address1, p.address2].filter(Boolean).join(', '),
              state: p.state,
              ...(p.instructions ? { instructions: p.instructions } : {}),
            })),
          }
        : {}),
      shopRules:
        agent?.knowledge ||
        'The shop has not written anything about its policies. For returns, delivery times or anything not covered here, hand over to the team.',
    };
  }

  // ── The customer ─────────────────────────────────────────────────────

  private async myOrders(args: Record<string, unknown>, scope: AgentToolScope) {
    if (!scope.customerId) {
      return {
        signedIn: false,
        note: "The customer isn't signed in, so their orders can't be looked up. They can sign in on the website, or the team can help.",
      };
    }
    const result = await this.customers.listCustomerOrders(
      { id: scope.customerId, companyId: scope.companyId, email: '' },
      scope.storeId,
      { limit: clamp(args.limit, 1, 10, 5) },
    );
    return {
      orders: result.items.map((o) => ({
        number: o.orderNumber,
        status: o.status,
        placed: new Date(o.createdAt).toISOString().slice(0, 10),
        // Named totalMinor (and left off the row's type), but it's
        // orders.total: the amount in naira, not kobo.
        total: money(
          (o as typeof o & { totalMinor: string | number | null }).totalMinor,
          o.currency ?? 'NGN',
        ),
        items: o.items.map((i) => `${i.quantity} × ${i.name}`),
      })),
      ...(result.items.length ? {} : { note: 'No orders yet.' }),
    };
  }

  /**
   * One order for a guest, when its number and the phone on it both match
   * (Tyler, 2026-11-17). Either wrong gets the same answer, so a guess
   * learns nothing. Never an address.
   */
  private async orderStatus(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const number = text(args.orderNumber, 40).toUpperCase().replace(/\s+/g, '');
    const phone = lastTenDigits(text(args.phone, 30));
    if (!number || !phone) {
      return {
        error: 'Ask for the order number and the phone number on the order.',
      };
    }
    // "ORD-000015", or the number alone ("15").
    const candidates = /^\d+$/.test(number)
      ? [number, `ORD-${number.padStart(6, '0')}`]
      : [number];
    const [order] = await this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        total: orders.total,
        currency: orders.currency,
        createdAt: orders.createdAt,
        shippingAddress: orders.shippingAddress,
        billingAddress: orders.billingAddress,
        customerPhone: customersTable.phone,
      })
      .from(orders)
      .leftJoin(customersTable, eq(customersTable.id, orders.customerId))
      .where(
        and(
          eq(orders.companyId, scope.companyId),
          eq(orders.storeId, scope.storeId),
          inArray(sql`upper(${orders.orderNumber})`, candidates),
        ),
      )
      .limit(1);
    const phones = [
      order?.shippingAddress?.phone,
      order?.billingAddress?.phone,
      order?.customerPhone,
    ]
      .map((p) => lastTenDigits(String(p ?? '')))
      .filter(Boolean);
    if (!order || !phones.includes(phone)) {
      return {
        found: false,
        note: 'No order matches that number and phone. Ask them to check both, or pass it to the team.',
      };
    }
    const items = await this.db
      .select({ name: orderItems.name, quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    return {
      found: true,
      number: order.orderNumber,
      status: order.status,
      placed: new Date(order.createdAt).toISOString().slice(0, 10),
      total: money(order.total, order.currency ?? 'NGN'),
      items: items.map((i) => `${i.quantity} × ${i.name}`),
    };
  }

  /**
   * The customer chose something: it's kept in the chat's cart, with no
   * link yet. Each item's quantity is set as given (0 takes it out); the
   * rest of the cart stays.
   */
  private async updateCart(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const asked = Array.isArray(args.items) ? args.items : [];
    if (!asked.length) return { error: 'Which items?' };
    const currency = await this.products.getStoreCurrency(scope.storeId);
    const resolved = await this.resolveItems(asked, scope);
    if ('error' in resolved) return resolved;
    const lines = await this.chatCart.apply(scope, resolved.changes, currency);
    return cartSummary(lines, currency);
  }

  /**
   * The link that opens the chat's cart on the shop's website, with
   * everything in it. Items given are set first, as update_cart does.
   */
  private async checkoutLink(
    args: Record<string, unknown>,
    scope: AgentToolScope,
  ) {
    const asked = Array.isArray(args.items) ? args.items : [];
    const currency = await this.products.getStoreCurrency(scope.storeId);
    const base = scope.mode === 'try' ? null : await this.storeUrl(scope);
    if (scope.mode === 'live' && !base) {
      return {
        error:
          "The shop has no website address yet, so there's nowhere to send a checkout link.",
      };
    }

    let lines: ChatCartLine[];
    if (asked.length) {
      const resolved = await this.resolveItems(asked, scope);
      if ('error' in resolved) return resolved;
      lines = await this.chatCart.apply(scope, resolved.changes, currency);
    } else {
      lines = await this.chatCart.lines(scope);
    }
    if (!lines.length) {
      return {
        error: 'Nothing has been chosen in this chat yet. Which items?',
      };
    }

    const summary = {
      ...cartSummary(lines, currency),
      note: 'Delivery is added at checkout.',
    };
    // Trying it in the admin makes no cart: a placeholder stands where the
    // link goes, so the reply reads exactly as a customer would get it.
    if (scope.mode === 'try') {
      return { ...summary, link: TRY_CHECKOUT_LINK };
    }
    // The abandoned-cart reminder's link: it restores the chat's cart on
    // the shop's own website.
    const link = await this.chatCart.link(scope, base as string);
    return link ? { ...summary, link } : { error: 'Which items?' };
  }

  /**
   * The products and options the model named, as cart lines: each found,
   * its option chosen, in stock and with enough of it. Any problem and
   * nothing changes: the model sorts it out with the customer first.
   */
  private async resolveItems(
    asked: unknown[],
    scope: AgentToolScope,
  ): Promise<
    { changes: ChatCartChange[] } | { error: string; problems?: string[] }
  > {
    if (asked.length > MAX_CHECKOUT_ITEMS) {
      return { error: `At most ${MAX_CHECKOUT_ITEMS} items at a time.` };
    }
    const changes: ChatCartChange[] = [];
    const problems: string[] = [];

    for (const raw of asked as Array<Record<string, unknown>>) {
      const detail = await this.findProduct(scope, text(raw?.product, 200));
      if (!detail) {
        problems.push(`"${text(raw?.product, 200)}" isn't in the shop.`);
        continue;
      }
      if (detail.type === 'bundle') {
        problems.push(
          `${detail.name} is a bundle; it's chosen on the website: ${detail.permalink}`,
        );
        continue;
      }
      const wanted = text(raw?.option, 100);
      const variant =
        detail.type === 'variable'
          ? wanted
            ? pickVariant(detail.variations, wanted)
            : null
          : (detail.variations[0] ?? null);
      if (!variant) {
        problems.push(
          wanted
            ? `"${wanted}" isn't an option of ${detail.name}.`
            : `${detail.name} needs an option chosen: ${detail.variations.map(optionLabel).join('; ')}.`,
        );
        continue;
      }
      const label = `${detail.name}${detail.type === 'variable' ? ` (${optionLabel(variant)})` : ''}`;
      // 0 takes it out of the cart: no stock to check.
      const quantity = clamp(raw?.quantity, 0, 99, 1);
      if (quantity > 0) {
        if (variant.stock_status !== 'instock') {
          problems.push(`${label} is out of stock.`);
          continue;
        }
        // More than one order can send: the variant's stock is its best
        // single online shop, as the website shows (best-shop-stock.ts).
        // The one count the customer is told, so they can take that many
        // now, or have the team sort out the rest.
        const most = Number(variant.stock_quantity);
        if (Number.isFinite(most) && most < quantity) {
          problems.push(
            `One order can send at most ${most} ${label}, not ${quantity}. Ask if they'd like ${most} now, or for the team to see about ${quantity}; call hand_over (needs_person) only if they want the team.`,
          );
          continue;
        }
      }
      changes.push({
        productId: detail.id,
        slug: detail.slug,
        variantId: variant.id,
        name: label,
        quantity,
        unitPrice: Number(variant.price),
      });
    }

    if (problems.length) {
      return { error: 'Some items need sorting out first.', problems };
    }
    return { changes };
  }

  // ── Helpers ──────────────────────────────────────────────────────────

  /** The shop's website, with no trailing slash, or null without one. */
  private async storeUrl(scope: AgentToolScope): Promise<string | null> {
    const { url } = await this.stores.getPrimaryStoreUrl(
      scope.companyId,
      scope.storeId,
    );
    return url ? url.replace(/\/+$/, '') : null;
  }

  private async listCards(
    scope: AgentToolScope,
    search: string,
    limit: number,
  ) {
    const [rows, currency, base] = await Promise.all([
      this.searchRows(scope, search, limit),
      this.products.getStoreCurrency(scope.storeId),
      this.storeUrl(scope),
    ]);
    // Bundles are priced and stocked from their items, as on the website.
    const cards = await this.bundles.withBundleListingPrices(
      scope.companyId,
      mapProductsListToStorefront(rows as any, currency),
      currency,
    );
    // The list prices a product from its cheapest option and calls it in
    // stock when any option is. Look each match up (10 at most) for its
    // options' own prices and stock, and what it is: otherwise "the king
    // size bed" is quoted at the double's price, and a sold-out colour
    // reads as available.
    const details = await Promise.all(
      cards.map((p) => this.loadDetail(scope, p.slug).catch(() => null)),
    );
    return cards.map((p, i) => {
      const detail = details[i];
      const listed =
        detail?.type === 'variable' &&
        detail.variations.length <= SEARCH_VARIANTS_SHOWN;
      const variants = listed
        ? detail.variations.map((v) => ({
            option: optionLabel(v),
            ...prices(v.price, v.regular_price, v.on_sale, currency),
            inStock: v.stock_status === 'instock',
          }))
        : undefined;
      // Too many to list: the options, and the sold-out ones by name.
      const soldOut = !listed && detail ? soldOutOptions(detail) : [];
      const about = detail ? plain(detail.description, ABOUT_CHARS) : '';
      return {
        name: p.name,
        slug: p.slug,
        ...prices(p.price, p.regular_price, p.on_sale, currency),
        inStock: p.stock_status === 'instock',
        ...(about ? { about } : {}),
        ...(variants
          ? { variants }
          : {
              ...optionsOf(p.attributes),
              ...(soldOut.length ? { soldOut } : {}),
            }),
        link: base ? `${base}${p.permalink}` : null,
        // The price as a number, for a price ceiling; dropped before the
        // model sees it.
        amount: Number(p.price) || 0,
      };
    });
  }

  /**
   * The storefront search, made forgiving for chat. It matches the whole
   * phrase as typed, so "beds" missed "Oak king bed" and "black sneakers"
   * missed "Sneakers, black". This searches the phrase, then each word in
   * the singular, and ranks products by how many of the words they match.
   */
  private async searchRows(
    scope: AgentToolScope,
    query: string,
    limit: number,
  ): Promise<Array<{ id: string; name: string; slug: string }>> {
    // The customer's words, and what shops tend to call the same thing.
    const words = [
      ...new Set(searchWords(query).flatMap((w) => [w, ...(SAME_AS[w] ?? [])])),
    ];
    const terms = query
      ? [query, ...words.filter((w) => w !== query.toLowerCase())]
      : [''];
    const found = await Promise.all(
      terms.map(
        (search) =>
          this.products.listProducts(scope.companyId, scope.storeId, {
            search,
            limit,
            offset: 0,
            channel: 'storefront',
          }) as Promise<Array<{ id: string; name: string; slug: string }>>,
      ),
    );
    const byId = new Map<string, { id: string; name: string; slug: string }>();
    for (const rows of found) {
      for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, row);
    }
    const hits = (name: string) => {
      const lower = name.toLowerCase();
      return words.filter((w) => lower.includes(w)).length;
    };
    // A stable sort keeps the store's own order between equal matches.
    return [...byId.values()]
      .map((row, i) => ({ row, i, score: hits(row.name) }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, limit)
      .map((r) => r.row);
  }

  /**
   * One product as the website shows it, by slug or else by name. Only
   * this store's: the slug lookup alone is company-wide.
   */
  private async findProduct(
    scope: AgentToolScope,
    ref: string,
  ): Promise<Detail | null> {
    if (!ref) return null;
    const bySlug = await this.loadDetail(scope, slugify(ref)).catch(() => null);
    if (bySlug) return bySlug;

    const [best] = await this.searchRows(scope, ref, 5);
    return best ? this.loadDetail(scope, best.slug) : null;
  }

  private async loadDetail(
    scope: AgentToolScope,
    slug: string,
  ): Promise<Detail | null> {
    const product = await this.products.getProductWithRelationsBySlug(
      scope.companyId,
      slug,
    );
    if (!product || (product as any).storeId !== scope.storeId) return null;
    const currency = await this.products.getStoreCurrency(scope.storeId);
    const detail = mapProductToDetailResponse(product as any, currency);
    if (detail.type !== 'bundle') return detail;
    const [priced] = await this.bundles.withBundleListingPrices(
      scope.companyId,
      [detail],
      currency,
    );
    return priced as Detail;
  }

  /** Names of the pickup points whose location can sell these variants. */
  private async pickupPointsHolding(
    scope: AgentToolScope,
    variantIds: string[],
  ): Promise<string[]> {
    if (!variantIds.length) return [];
    const points = await this.pickup.listStorefront(
      scope.companyId,
      scope.storeId,
    );
    if (!points.length) return [];
    const rows = await this.db
      .select({ locationId: inventoryItems.locationId })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, scope.companyId),
          inArray(inventoryItems.productVariantId, variantIds),
          inArray(
            inventoryItems.locationId,
            points.map((p) => p.inventoryLocationId),
          ),
        ),
      )
      .groupBy(inventoryItems.locationId)
      // Sellable, as the website counts it: on hand less held and safety.
      .having(
        sql`SUM(${inventoryItems.available}) - SUM(${inventoryItems.reserved}) - SUM(${inventoryItems.safetyStock}) > 0`,
      );
    const holding = new Set(rows.map((r) => r.locationId));
    return points
      .filter((p) => holding.has(p.inventoryLocationId))
      .map((p) => p.name);
  }

  private async footer(storeId: string): Promise<any> {
    try {
      const resolved =
        await this.storefrontConfig.getResolvedByStoreId(storeId);
      return (resolved as any)?.footer ?? null;
    } catch {
      return null;
    }
  }
}

// ── Pure helpers ───────────────────────────────────────────────────────

/** A string argument, trimmed and cut to length; '' when not a string. */
function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * When delivery is free, said whole: "freeOver: ₦500,000" alone was read
 * backwards ("the sofa is over ₦500,000, so the fee applies").
 */
function freeFrom(threshold: number | string, currency: string) {
  return `Free when the order comes to ${money(threshold, currency)} or more`;
}

function prices(
  price: string,
  regular: string,
  onSale: boolean,
  currency: string,
) {
  return {
    price: money(price, currency),
    ...(onSale && Number(regular) > Number(price)
      ? { wasPrice: money(regular, currency) }
      : {}),
  };
}

function optionsOf(attributes: unknown) {
  const list = Array.isArray(attributes)
    ? (attributes as Array<{ name?: string; options?: unknown }>)
    : [];
  const options = list
    .filter((a) => a?.name && Array.isArray(a.options) && a.options.length)
    .map((a) => ({
      name: a.name!,
      values: (a.options as string[]).slice(0, 20),
    }));
  return options.length ? { options } : {};
}

/**
 * The options that are sold out, for a product that's in stock in others.
 * Without them, a search reads "grey" as available because grey is one of
 * the colours.
 */
function soldOutOptions(d: Detail): string[] {
  if (d.type !== 'variable' || d.stock_status !== 'instock') return [];
  return d.variations
    .filter((v) => v.stock_status !== 'instock')
    .map(optionLabel)
    .slice(0, 20);
}

function cardFromDetail(d: Detail, currency: string, base: string | null) {
  const soldOut = soldOutOptions(d);
  return {
    name: d.name,
    slug: d.slug,
    ...prices(d.price, d.regular_price, d.on_sale, currency),
    inStock: d.stock_status === 'instock',
    ...(soldOut.length ? { soldOut } : {}),
    ...optionsOf(d.attributes),
    link: base ? `${base}${d.permalink}` : null,
  };
}

/** "Size: 42 / Colour: Black" */
export function optionLabel(v: Variation): string {
  return v.attributes.map((a) => `${a.name}: ${a.option}`).join(' / ');
}

/**
 * The variant a customer means: its id, or the option values they named
 * ("42", "black 42", "Size 42 / Black"), matched on whole values.
 */
export function pickVariant(
  variants: Variation[],
  wanted: string,
): Variation | null {
  const byId = variants.find((v) => v.id === wanted);
  if (byId) return byId;
  const words = normalise(wanted);
  const scored = variants
    .map((v) => {
      const values = v.attributes.map((a) => normalise(a.option));
      const hits = values.filter((value) => containsPhrase(words, value));
      return {
        v,
        hits: hits.length,
        all: hits.length === values.length,
        // How much of what was asked the option's names cover, so "grand
        // king" is Grand King, not King, and "twin xl" is Twin XL.
        covered: hits.reduce((n, value) => n + value.trim().length, 0),
      };
    })
    .filter((s) => s.hits > 0);
  if (scored.length) {
    // Every option named beats some; then the most specific wins, and a
    // tie is ambiguous.
    const full = scored.filter((s) => s.all);
    const best = Math.max(...scored.map((s) => s.hits));
    const pool = full.length ? full : scored.filter((s) => s.hits === best);
    const most = Math.max(...pool.map((s) => s.covered));
    const top = pool.filter((s) => s.covered === most);
    return top.length === 1 ? top[0].v : null;
  }
  // No option named whole: a shorter name for exactly one of them ("Full"
  // for a "Full/Queen" size).
  const within = variants.filter((v) =>
    v.attributes.some((a) => containsPhrase(normalise(a.option), words)),
  );
  return within.length === 1 ? within[0] : null;
}

function normalise(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

function containsPhrase(haystack: string, needle: string): boolean {
  return needle.trim() !== '' && haystack.includes(needle);
}

// Words customers use for what shops call something else: "beddings" are
// a bedsheet set, a "couch" is a sofa.
const SAME_AS: Record<string, string[]> = {
  bedding: ['bedsheet'],
  sheet: ['bedsheet'],
  couch: ['sofa'],
  settee: ['sofa'],
  wardrobe: ['closet'],
  closet: ['wardrobe'],
};

// Short words worth searching for: "tv stand" is a TV console.
const SHORT_WORDS = new Set(['tv', 'ac']);

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'any',
  'do',
  'for',
  'have',
  'i',
  'in',
  'is',
  'it',
  'me',
  'my',
  'need',
  'of',
  'please',
  'pls',
  'show',
  'some',
  'the',
  'to',
  'want',
  'with',
  'you',
  'your',
]);

/** "Kids' Shoes" → ["kid", "shoe"]: the words worth searching, singular. */
export function searchWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => (w.length >= 3 || SHORT_WORDS.has(w)) && !STOP_WORDS.has(w))
    .map(singular);
  return [...new Set(words)].slice(0, 4);
}

function singular(word: string): string {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

/** A phone as its last ten digits: "+234 803 123 4567" and "08031234567" match. */
function lastTenDigits(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** HTML descriptions as plain text, cut at a word near `max`. */
function plain(html: string, max: number): string {
  const textOnly = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  if (textOnly.length <= max) return textOnly;
  const cut = textOnly.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max)}…`;
}

function notFound(ref: unknown) {
  return {
    error: `No product called "${text(ref, 200)}" in the shop. Try search_products.`,
  };
}
