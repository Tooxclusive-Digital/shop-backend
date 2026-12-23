import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { formatInTimeZone } from 'date-fns-tz';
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
import { PaymentMethodsService } from 'src/domains/finance/payment/services/payment-methods.service';
import { customerPaymentMethodLabel } from 'src/domains/finance/payment/payment-method-label';
import { StorefrontConfigService } from 'src/domains/storefront-config/services/storefront-config.service';
import { CustomersService } from 'src/domains/customers/customers.service';
import { ServicesService } from 'src/domains/booking/services/services.service';
import { ServiceCategoriesService } from 'src/domains/booking/services/service-categories.service';
import { ServiceAddonsService } from 'src/domains/booking/services/service-addons.service';
import { AvailabilitySlotsService } from 'src/domains/booking/services/availability-slots.service';
import { BookingProfileService } from 'src/domains/booking/services/booking-profile.service';
import {
  AgentCartService,
  type ChatCartChange,
  type ChatCartScope,
} from './agent-cart.service';
import { AgentSettingsService } from './agent-settings.service';

/** Who the agent is talking to, from the signed conversation context. */
export type AgentDataScope = ChatCartScope;

/**
 * What shop-ai's Temi tools may read and change. The cart calls also need
 * a cart tool in the turn (checkout links on): see the internal controller.
 */
export const AGENT_DATA_NAMES: readonly string[] = [
  'shop',
  'products.search',
  'products.details',
  'collections.list',
  'collections.products',
  'delivery.options',
  'pickup.points',
  'pickup.holding',
  'store.info',
  'orders.mine',
  'orders.lookup',
  'cart.lines',
  'cart.set',
  'cart.link',
  'services.list',
  'services.times',
];
export const CART_DATA = new Set(['cart.lines', 'cart.set', 'cart.link']);
/** The services data: only for a turn with the service tools. */
export const SERVICE_DATA = new Set(['services.list', 'services.times']);

// The phrase as typed, then up to four words and what shops call them.
const MAX_TERMS = 10;
const MAX_SLUGS = 40;
const MAX_CART_ITEMS = 10;
const MAX_SERVICES = 100;
// Free times: one day asked for, or the next days with any, looking up to
// two weeks ahead and stopping at three days that have times.
const TIMES_LOOK_AHEAD_DAYS = 14;
const TIMES_DAYS_WITH_TIMES = 3;
const TIMES_PER_DAY = 24;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Detail = ReturnType<typeof mapProductToDetailResponse>;
type Variation = Detail['variations'][number];

/**
 * The sales agent's data: what the shop already shows customers on its
 * website, the context's own customer's orders, and the chat's cart. No
 * sentences: how it's put to the customer is shop-ai's (its Temi tools),
 * so changing what the agent says or how it matches what a customer typed
 * never needs the backend (Tyler, 2026-11-18). The rules stay here: an
 * order is only found with its phone number, prices come from the
 * products, and a live cart takes only what one shop can send.
 */
@Injectable()
export class AgentDataService {
  private readonly logger = new Logger(AgentDataService.name);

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
    private readonly settings: AgentSettingsService,
    private readonly bookingServices: ServicesService,
    private readonly serviceCategories: ServiceCategoriesService,
    private readonly serviceAddons: ServiceAddonsService,
    private readonly slots: AvailabilitySlotsService,
    private readonly bookingProfile: BookingProfileService,
  ) {}

  async run(
    name: string,
    args: Record<string, unknown>,
    scope: AgentDataScope,
  ): Promise<unknown> {
    try {
      switch (name) {
        case 'shop':
          return await this.shop(scope);
        case 'products.search':
          return await this.search(args, scope);
        case 'products.details':
          return await this.details(args, scope);
        case 'collections.list':
          return await this.collections(scope);
        case 'collections.products':
          return await this.collectionProducts(args, scope);
        case 'delivery.options':
          return await this.delivery(args, scope);
        case 'pickup.points':
          return await this.pickupPoints(args, scope);
        case 'pickup.holding':
          return {
            names: await this.pickupPointsHolding(
              scope,
              strings(args.variantIds, 100, 64),
            ),
          };
        case 'store.info':
          return await this.storeInfo(scope);
        case 'orders.mine':
          return await this.myOrders(args, scope);
        case 'orders.lookup':
          return await this.lookupOrder(args, scope);
        case 'cart.lines':
          return { lines: await this.chatCart.lines(scope) };
        case 'cart.set':
          return await this.setCart(args, scope);
        case 'cart.link':
          return await this.cartLink(scope);
        case 'services.list':
          return await this.servicesList(scope);
        case 'services.times':
          return await this.serviceTimes(args, scope);
        default:
          return { error: `Unknown data: ${name}` };
      }
    } catch (err) {
      // A service's own message (e.g. the cart's "Only 4 can be sent in one
      // order.") goes back as it is; anything else stays here.
      if (err instanceof HttpException) {
        return { error: err.message };
      }
      this.logger.error(`Agent data ${name} failed`, err as Error);
      return { failed: true };
    }
  }

  /** The shop's currency and website, and whether this is a Try chat. */
  private async shop(scope: AgentDataScope) {
    const [currency, website] = await Promise.all([
      this.products.getStoreCurrency(scope.storeId),
      this.storeUrl(scope),
    ]);
    return { currency, website, mode: scope.mode };
  }

  // ── Products ─────────────────────────────────────────────────────────

  /**
   * The storefront search for each term, as the website lists products:
   * priced from their options, bundles from their items. shop-ai picks
   * the terms from what the customer typed and ranks what comes back.
   */
  private async search(args: Record<string, unknown>, scope: AgentDataScope) {
    const terms = strings(args.terms, MAX_TERMS, 100, true);
    const limit = clamp(args.limit, 1, 40, 5);
    const currency = await this.products.getStoreCurrency(scope.storeId);
    const results = await Promise.all(
      (terms.length ? terms : ['']).map(async (search) => {
        const rows = await this.products.listProducts(
          scope.companyId,
          scope.storeId,
          { search, limit, offset: 0, channel: 'storefront' },
        );
        const cards = await this.bundles.withBundleListingPrices(
          scope.companyId,
          mapProductsListToStorefront(rows as any, currency),
          currency,
        );
        return cards.map((p: any) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          permalink: p.permalink,
          price: p.price,
          regular_price: p.regular_price,
          on_sale: p.on_sale,
          stock_status: p.stock_status,
          attributes: p.attributes ?? [],
        }));
      }),
    );
    return { results };
  }

  /** Each product as its page shows it, or null when it isn't this shop's. */
  private async details(args: Record<string, unknown>, scope: AgentDataScope) {
    const slugs = strings(args.slugs, MAX_SLUGS, 200);
    const details = await Promise.all(
      slugs.map((slug) => this.loadDetail(scope, slug).catch(() => null)),
    );
    return { details: details.map((d) => (d ? detailOf(d) : null)) };
  }

  private async collections(scope: AgentDataScope) {
    const all = (await this.categories.getCategoriesWithLimit(
      scope.companyId,
      scope.storeId,
    )) as Array<{ name: string; slug: string }>;
    return { collections: all.map((c) => ({ name: c.name, slug: c.slug })) };
  }

  /** The products in a collection, in the shop's order, by slug. */
  private async collectionProducts(
    args: Record<string, unknown>,
    scope: AgentDataScope,
  ) {
    const result = await this.products.listCollectionProductsByCategorySlug(
      scope.companyId,
      scope.storeId,
      text(args.slug, 200),
      { limit: clamp(args.limit, 1, 10, 6), offset: 0 },
    );
    const rows = (result?.products ?? []) as Array<{ slug: string }>;
    return { slugs: rows.map((r) => r.slug) };
  }

  // ── Delivery and pickup ──────────────────────────────────────────────

  /** The delivery options for a state, or every one without a state. */
  private async delivery(args: Record<string, unknown>, scope: AgentDataScope) {
    const state = text(args.state, 80) || undefined;
    const options = await this.shipping.listForState(
      scope.companyId,
      scope.storeId,
      state,
    );
    return {
      options: options.map((o) => ({
        name: o.name,
        pricingMode: o.pricingMode,
        price: o.price,
        freeShippingThreshold: o.freeShippingThreshold ?? null,
        states: Array.isArray(o.states) ? (o.states as string[]) : [],
      })),
    };
  }

  private async pickupPoints(
    args: Record<string, unknown>,
    scope: AgentDataScope,
  ) {
    const state = text(args.state, 80) || undefined;
    const rows = await this.pickup.listStorefront(
      scope.companyId,
      scope.storeId,
      state,
    );
    return {
      points: rows.map((p) => ({
        name: p.name,
        address1: p.address1 ?? null,
        address2: p.address2 ?? null,
        state: p.state,
        instructions: p.instructions ?? null,
      })),
    };
  }

  /** Names of the pickup points whose location can sell these variants. */
  private async pickupPointsHolding(
    scope: AgentDataScope,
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

  // ── The shop ─────────────────────────────────────────────────────────

  /**
   * The shop's contact details, how it takes payment and what it wrote
   * about its policies. Delivery and pickup are their own calls.
   */
  private async storeInfo(scope: AgentDataScope) {
    const [store, methods, footer, agent] = await Promise.all([
      this.stores.getStoreById(scope.companyId, scope.storeId),
      this.paymentMethods.getCheckoutMethods(scope.companyId, scope.storeId),
      this.footer(scope.storeId),
      this.settings.get(scope.companyId, scope.storeId),
    ]);
    const contact = Array.isArray(footer?.contacts?.lines)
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
      email: store?.storeEmail || null,
      contact,
      social,
      payment: methods.methods.map((m: any) => ({
        method: m.method as string,
        // The shop's own name for an online method, as checkout shows it.
        label: customerPaymentMethodLabel(m.method),
        ...(m.bankDetails
          ? {
              // As stored: a detail left out stays out.
              bankDetails: {
                bankName: m.bankDetails.bankName,
                accountName: m.bankDetails.accountName,
                accountNumber: m.bankDetails.accountNumber,
                instructions: m.bankDetails.instructions,
              },
            }
          : {}),
        ...(m.note !== undefined ? { note: m.note } : {}),
      })),
      knowledge: agent?.knowledge || null,
    };
  }

  // ── The customer ─────────────────────────────────────────────────────

  private async myOrders(args: Record<string, unknown>, scope: AgentDataScope) {
    if (!scope.customerId) return { signedIn: false };
    const result = await this.customers.listCustomerOrders(
      { id: scope.customerId, companyId: scope.companyId, email: '' },
      scope.storeId,
      { limit: clamp(args.limit, 1, 10, 5) },
    );
    return {
      signedIn: true,
      orders: result.items.map((o) => ({
        number: o.orderNumber,
        status: o.status,
        createdAt: new Date(o.createdAt).toISOString(),
        // Named totalMinor (and left off the row's type), but it's
        // orders.total: the amount in naira, not kobo.
        total: (o as typeof o & { totalMinor: string | number | null })
          .totalMinor,
        currency: o.currency ?? 'NGN',
        items: o.items.map((i) => ({ quantity: i.quantity, name: i.name })),
      })),
    };
  }

  /**
   * One order for a guest, when its number and the phone on it both match
   * (Tyler, 2026-11-17). Either wrong gets the same answer, so a guess
   * learns nothing. Never an address.
   */
  private async lookupOrder(
    args: Record<string, unknown>,
    scope: AgentDataScope,
  ) {
    const number = text(args.orderNumber, 40).toUpperCase().replace(/\s+/g, '');
    const phone = lastTenDigits(text(args.phone, 30));
    if (!number || !phone) return { found: false };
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
    if (!order || !phones.includes(phone)) return { found: false };
    const items = await this.db
      .select({ name: orderItems.name, quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    return {
      found: true,
      order: {
        number: order.orderNumber,
        status: order.status,
        createdAt: new Date(order.createdAt).toISOString(),
        total: order.total,
        currency: order.currency ?? 'NGN',
        items: items.map((i) => ({ quantity: i.quantity, name: i.name })),
      },
    };
  }

  // ── The chat's cart ──────────────────────────────────────────────────

  /**
   * Sets each item's quantity in the chat's cart (0 takes it out); the
   * rest stays. shop-ai has matched what the customer asked for to a
   * product and option; the price and name come from the product here.
   */
  private async setCart(args: Record<string, unknown>, scope: AgentDataScope) {
    const asked = (Array.isArray(args.items) ? args.items : []).slice(
      0,
      MAX_CART_ITEMS,
    ) as Array<Record<string, unknown>>;
    if (!asked.length) return { error: 'Which items?' };
    const changes: ChatCartChange[] = [];
    for (const item of asked) {
      const detail = await this.loadDetail(scope, text(item?.slug, 200));
      if (!detail || detail.type === 'bundle') {
        return { error: 'That product cannot be added from the chat.' };
      }
      const variant =
        detail.type === 'variable'
          ? detail.variations.find((v) => v.id === text(item?.variantId, 64))
          : (detail.variations[0] ?? null);
      if (!variant) return { error: 'That option is not one of its options.' };
      changes.push({
        productId: detail.id,
        slug: detail.slug,
        variantId: variant.id,
        name: `${detail.name}${detail.type === 'variable' ? ` (${optionLabel(variant)})` : ''}`,
        quantity: clamp(item?.quantity, 0, 99, 1),
        unitPrice: Number(variant.price),
      });
    }
    const currency = await this.products.getStoreCurrency(scope.storeId);
    return { lines: await this.chatCart.apply(scope, changes, currency) };
  }

  /**
   * The link that opens the chat's cart on the shop's website. Null when
   * there's no cart, or (website null) no website to send it to. A Try
   * chat has no real cart, so no link.
   */
  private async cartLink(scope: AgentDataScope) {
    if (scope.mode === 'try') return { link: null, website: null };
    const website = await this.storeUrl(scope);
    if (!website) return { link: null, website: null };
    return { link: await this.chatCart.link(scope, website), website };
  }

  // ── Services (bookings) ──────────────────────────────────────────────

  /**
   * The services a store takes bookings for, as its booking pages show
   * them: price, deposit, length, who does it and the page to book on,
   * with the store's add-ons, opening hours and address. Nothing for a
   * store that doesn't take bookings, as on its website.
   */
  private async servicesList(scope: AgentDataScope) {
    const { companyId, storeId } = scope;
    if (!(await this.bookingServices.storeTakesBookings(companyId, storeId))) {
      return { bookings: false, services: [] };
    }
    const [rows, categories, addons, profile, website, currency] =
      await Promise.all([
        this.bookingServices.list(companyId, storeId, { activeOnly: true }),
        this.serviceCategories.list(companyId, storeId),
        this.serviceAddons.list(companyId, storeId, { activeOnly: true }),
        this.bookingProfile.getStorefrontProfile(companyId, storeId),
        this.storeUrl(scope),
        this.bookingServices.getStoreCurrency(storeId),
      ]);
    const categoryOf = new Map(
      categories.filter((c) => c.isActive).map((c) => [c.id, c.name]),
    );
    return {
      bookings: true,
      currency,
      services: rows.slice(0, MAX_SERVICES).map((s) => ({
        slug: s.slug,
        name: s.name,
        category: (s.categoryId && categoryOf.get(s.categoryId)) || null,
        description: s.description ?? '',
        features: s.featuresHtml ?? '',
        pricingType: s.pricingType,
        priceMinor: s.priceMinor,
        priceSuffix: s.priceSuffix,
        depositPercent: s.depositPercent,
        durationMinutes: s.durationMinutes,
        maxPartySize: s.maxPartySize,
        bookableOnline: s.isBookableOnline,
        link: website ? `${website}/services/${s.slug}` : null,
        staff: profile.team
          .filter((m) => m.serviceIds.includes(s.id))
          .map((m) => m.name),
      })),
      addons: addons.map((a) => ({
        name: a.name,
        description: a.description ?? '',
        priceMinor: a.priceMinor,
      })),
      hours: profile.hours,
      location: profile.location,
      timezone: profile.timezone,
    };
  }

  /**
   * A service's free start times, from the same availability its booking
   * page uses (staff hours, days off, bookings already made, lead time):
   * on one day, or the next days that have any. In the store's own time.
   * Nothing is held: the customer books on the service's page.
   */
  private async serviceTimes(
    args: Record<string, unknown>,
    scope: AgentDataScope,
  ) {
    const { companyId, storeId } = scope;
    if (!(await this.bookingServices.storeTakesBookings(companyId, storeId))) {
      return { error: "This shop doesn't take bookings." };
    }
    const slug = text(args.slug, 200);
    const service = slug
      ? await this.bookingServices
          .getBySlug(companyId, storeId, slug)
          .catch(() => null)
      : null;
    if (!service || !service.isActive) return { found: false };

    const website = await this.storeUrl(scope);
    const link = website ? `${website}/services/${service.slug}` : null;
    if (!service.isBookableOnline) {
      return { found: true, name: service.name, bookableOnline: false, link };
    }

    const profile = await this.bookingProfile.getStorefrontProfile(
      companyId,
      storeId,
    );
    const timezone = profile.timezone || 'UTC';
    const asked = text(args.date, 10);
    const dates = DATE_RE.test(asked)
      ? [asked]
      : nextDates(timezone, TIMES_LOOK_AHEAD_DAYS);

    const days: Array<{ date: string; times: string[] }> = [];
    for (const date of dates) {
      const slots = await this.slots.getAvailableSlots(
        companyId,
        storeId,
        service.id,
        date,
      );
      // Several people can do a service: a time anyone has is free.
      const times = [
        ...new Set(
          slots.map((s) =>
            formatInTimeZone(new Date(s.startAt), timezone, 'HH:mm'),
          ),
        ),
      ].sort();
      if (times.length || dates.length === 1) {
        days.push({ date, times: times.slice(0, TIMES_PER_DAY) });
      }
      if (
        dates.length > 1 &&
        days.filter((d) => d.times.length).length >= TIMES_DAYS_WITH_TIMES
      ) {
        break;
      }
    }
    return {
      found: true,
      name: service.name,
      bookableOnline: true,
      timezone,
      link,
      days,
      lookedAheadDays: dates.length,
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────

  /** The shop's website, with no trailing slash, or null without one. */
  private async storeUrl(scope: AgentDataScope): Promise<string | null> {
    const { url } = await this.stores.getPrimaryStoreUrl(
      scope.companyId,
      scope.storeId,
    );
    return url ? url.replace(/\/+$/, '') : null;
  }

  /** One product as this store's website shows it, by slug. */
  private async loadDetail(
    scope: AgentDataScope,
    slug: string,
  ): Promise<Detail | null> {
    if (!slug) return null;
    const product = await this.products
      .getProductWithRelationsBySlug(scope.companyId, scope.storeId, slug)
      .catch((err) => {
        if (err instanceof NotFoundException) return null;
        throw err;
      });
    if (!product) return null;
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

/** A product's page as data: no wording, the fields the tools read. */
function detailOf(d: Detail) {
  return {
    id: d.id,
    name: d.name,
    slug: d.slug,
    permalink: d.permalink,
    type: d.type,
    price: d.price,
    regular_price: d.regular_price,
    on_sale: d.on_sale,
    stock_status: d.stock_status,
    description: d.description ?? '',
    attributes: d.attributes ?? [],
    variations: d.variations.map((v) => ({
      id: v.id,
      attributes: v.attributes.map((a) => ({ name: a.name, option: a.option })),
      price: v.price,
      regular_price: v.regular_price,
      on_sale: v.on_sale,
      stock_status: v.stock_status,
      // Sellable stock at the online locations added up (online-stock.ts):
      // what an order can take.
      stock_quantity: v.stock_quantity,
    })),
    ...(d.bundle_components?.length
      ? {
          bundle_components: d.bundle_components.map((c) => ({
            quantity: c.quantity,
            name: c.name,
          })),
        }
      : {}),
  };
}

/** "Size: 42 / Colour: Black": how the cart names a line's option. */
function optionLabel(v: Variation): string {
  return v.attributes.map((a) => `${a.name}: ${a.option}`).join(' / ');
}

/** A string argument, trimmed and cut to length; '' when not a string. */
function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** A list of string arguments, each trimmed and cut; empty ones dropped
 * unless kept (a search for '' lists the shop). */
function strings(
  value: unknown,
  maxItems: number,
  maxLength: number,
  keepEmpty = false,
): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, maxLength))
    .filter((v) => keepEmpty || v !== '')
    .slice(0, maxItems);
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/** Today and the days after it, as "YYYY-MM-DD" in a timezone. */
export function nextDates(timezone: string, count: number, from = new Date()) {
  const today = formatInTimeZone(from, timezone, 'yyyy-MM-dd');
  const [y, m, d] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10),
  );
}

/** A phone as its last ten digits: "+234 803 123 4567" and "08031234567" match. */
function lastTenDigits(phone: string): string {
  const digits = phone.replace(/\D+/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}
