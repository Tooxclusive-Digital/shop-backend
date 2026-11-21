import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  inventoryLocations,
  orders as ordersTable,
  payments as paymentsTable,
} from 'src/infrastructure/drizzle/schema';
import { DashboardAnalyticsService } from 'src/domains/analytics/services/dashboard-analytics.service';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import {
  OrdersService,
  type OrderLocationScope,
} from 'src/domains/commerce/orders/orders.service';
import { OrderDispatchService } from 'src/domains/commerce/orders/order-dispatch.service';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { CustomerSummaryService } from 'src/domains/customers/summary/customer-summary.service';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import {
  AssistantBookingsService,
  BOOKING_TOOLS,
  BOOKING_TOOL_PERMISSIONS,
} from './assistant-bookings.service';
import { ReviewsService } from 'src/domains/reviews/reviews.service';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import { MailService } from 'src/domains/mail/mail.service';
import { FollowUpsService } from 'src/domains/pipeline/follow-ups.service';
import { MerchantWalletService } from 'src/domains/billing/wallet/merchant-wallet.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import type { User } from 'src/domains/iam/types/user.type';
import { samePrefix } from '../actions/kinds/orders-shared';

/** Who is asking, from the signed turn: tools read what they may read. */
export type RecordsScope = {
  companyId: string;
  storeId: string;
  userId?: string;
  permissions?: string[];
};

type Row = Record<string, unknown>;
type Range = { from: Date; to: Date };
/** What the tools service lends: its date presets and its plan check. */
export type RecordsHelpers = {
  range: (preset?: string) => Range;
  planAllows: (feature: PlanFeatureKey) => Promise<boolean>;
};

// The periods and limits the record tools accept. Their definitions, as
// the model reads them, are shop-ai's (src/domains/assistant/
// assistant.tools.ts there) and offer the same.
const RANGES = [
  'today',
  'yesterday',
  '7d',
  '30d',
  '90d',
  '365d',
  'last_week',
  'last_month',
  '12m',
];
const LIMIT_DEFAULT = 10;
const LIMIT_MAX = 30;

/** The page permission each tool needs, like the rest (assistant-tool-access). */
export const RECORD_TOOL_PERMISSIONS: Record<string, string | null> = {
  find_orders: 'orders.read',
  get_order: 'orders.read',
  get_order_status_counts: 'orders.read',
  find_customers: 'customers.read',
  get_customer: 'customers.read',
  // The Bookings pages' tools (assistant-bookings.service.ts).
  ...BOOKING_TOOL_PERMISSIONS,
  get_quotes: 'quotes.read',
  get_quote: 'quotes.read',
  get_dispatches: 'inventory.dispatches.read',
  get_reviews: 'reviews.read',
  get_payment_links: 'orders.read',
  get_contact_messages: 'mail.messages.read',
  get_follow_ups: 'deals.read',
  get_payout_wallet: 'billing.payments.read',
  get_plugins: null,
  get_website_traffic: 'analytics.read',
  get_sales_by_location: 'analytics.read',
};

const num = (v: unknown) =>
  v === null || v === undefined || v === '' ? null : Number(v);
/** A true minor-unit (kobo) amount as currency. */
const fromMinor = (v: unknown) => {
  const n = num(v);
  return n === null ? null : Math.round(n) / 100;
};
const limitOf = (v: unknown) =>
  typeof v === 'number' && v > 0
    ? Math.min(Math.floor(v), LIMIT_MAX)
    : LIMIT_DEFAULT;
const day = (d: Date) => d.toISOString().slice(0, 10);
const pick = (row: Row, keys: string[]) =>
  Object.fromEntries(
    keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]),
  );
/** Counts arrive from Postgres as text: numbers again, lists capped. */
const numerify = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.slice(0, 10).map(numerify);
  if (value instanceof Date) return value;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Row).map(([k, v]) => [k, numerify(v)]),
    );
  }
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  return value;
};
/** Overdue, today or upcoming, against the follow-ups page's own today. */
const followUpWhen = (dueAt: unknown, today: unknown) => {
  if (!dueAt || typeof today !== 'string') return undefined;
  const due = new Date(String(dueAt)).toISOString().slice(0, 10);
  return due < today ? 'overdue' : due === today ? 'today' : 'upcoming';
};
/** An order number as typed ("1043", "#1043", "ord-1043") for searching. */
const orderNumberText = (s: string) => s.trim().replace(/^#/, '');

@Injectable()
export class AssistantRecordsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly orders: OrdersService,
    private readonly dispatches: OrderDispatchService,
    private readonly adminCustomers: AdminCustomersService,
    private readonly customerSummary: CustomerSummaryService,
    private readonly quotes: QuoteService,
    private readonly bookings: AssistantBookingsService,
    private readonly reviews: ReviewsService,
    private readonly paymentLinks: PaymentLinksService,
    private readonly mail: MailService,
    private readonly followUps: FollowUpsService,
    private readonly wallet: MerchantWalletService,
    private readonly companySettings: CompanySettingsService,
    private readonly websiteAnalytics: DashboardAnalyticsService,
  ) {}

  handles(name: string) {
    return name in RECORD_TOOL_PERMISSIONS;
  }

  /** `helpers` lends the tools service's date presets and plan check. */
  async run(
    name: string,
    args: Record<string, unknown>,
    scope: RecordsScope,
    helpers: RecordsHelpers,
  ): Promise<unknown> {
    const { range } = helpers;
    if (BOOKING_TOOLS.has(name)) {
      return this.bookings.run(name, args, scope, range);
    }
    switch (name) {
      case 'find_orders': {
        // Same for a search that lands on one order.
        const found = await this.findOrders(args, scope, range);
        const only = 'orders' in found && found.orders.length === 1;
        if (!only) return found;
        return {
          ...found,
          details: await this.getOrder({ orderId: found.orders[0].id }, scope),
        };
      }
      case 'get_order':
        return this.getOrder(args, scope);
      case 'get_order_status_counts':
        return this.orders.getStatusCounts(
          scope.companyId,
          scope.storeId,
          this.orderScope(scope),
        );
      case 'find_customers': {
        // One match is almost always "tell me about X": give the profile
        // too, so the answer doesn't hang on which tool the model picked.
        const found = await this.findCustomers(
          String(args.search ?? ''),
          scope,
          args.limit,
        );
        if (found.customers.length !== 1) return found;
        return {
          ...found,
          profile: await this.getCustomer(
            { customerId: String(found.customers[0].id) },
            scope,
          ),
        };
      }
      case 'get_customer':
        return this.getCustomer(args, scope);
      case 'get_quotes':
        return this.getQuotes(args, scope);
      case 'get_quote':
        return this.getQuote(args, scope);
      case 'get_dispatches':
        return this.getDispatches(args, scope);
      case 'get_reviews':
        return this.getReviews(args, scope);
      case 'get_payment_links':
        return this.getPaymentLinks(scope);
      case 'get_contact_messages':
        return this.getContactMessages(args, scope);
      case 'get_follow_ups':
        return this.getFollowUps(args, scope);
      case 'get_payout_wallet':
        return this.getPayoutWallet(args, scope, range);
      case 'get_plugins':
        return this.getPlugins(scope);
      case 'get_website_traffic':
        return this.getWebsiteTraffic(args, scope, helpers);
      case 'get_sales_by_location':
        return this.getSalesByLocation(args, scope, range);
      default:
        return { error: `Unknown tool: ${name}` };
    }
  }

  // Orders: the same location rule as the Orders page (orderScope in
  // orders.controller.ts). People see their own locations' orders unless
  // they may see every location.
  private orderScope(scope: RecordsScope): OrderLocationScope {
    if (scope.permissions?.includes(ALL_LOCATIONS_PERMISSION)) return null;
    // No person on the turn means nobody's locations: see none.
    return { userId: scope.userId ?? '00000000-0000-0000-0000-000000000000' };
  }

  /** The turn's person as the services that take a User expect. */
  private actor(scope: RecordsScope) {
    return {
      id: scope.userId ?? '',
      companyId: scope.companyId,
      permissions: scope.permissions ?? [],
    } as unknown as User;
  }

  private orderRow(o: Row) {
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      link: `/sales/orders/${String(o.id)}`,
      status: o.status,
      channel: o.channel,
      customer: o.customerName ?? null,
      total: num(o.total),
      currency: o.currency,
      items: o.itemCount ?? undefined,
      firstItem: o.firstItemName ?? undefined,
      placedAt: o.createdAt,
      paidAt: o.paidAt ?? null,
      fulfilledAt: o.fulfilledAt ?? null,
    };
  }

  private async findOrders(
    args: Row,
    scope: RecordsScope,
    range: (preset?: string) => Range,
  ) {
    const limit = limitOf(args.limit);
    let customerId: string | undefined;
    let matchedCustomer: string | undefined;
    if (typeof args.customer === 'string' && args.customer.trim()) {
      const found = await this.findCustomers(args.customer, scope, 1);
      const first = found.customers[0];
      if (!first) {
        return {
          orders: [],
          note: `No customer matches "${args.customer}".`,
        };
      }
      customerId = String(first.id);
      matchedCustomer = String(first.name);
    }
    const fromDate =
      typeof args.range === 'string' && RANGES.includes(args.range)
        ? range(args.range).from.toISOString()
        : undefined;
    const result = await this.orders.listOrders(
      scope.companyId,
      {
        storeId: scope.storeId,
        search:
          typeof args.search === 'string' && args.search.trim()
            ? orderNumberText(args.search)
            : undefined,
        status: typeof args.status === 'string' ? args.status : undefined,
        channel: typeof args.channel === 'string' ? args.channel : undefined,
        fromDate,
        customerId,
        limit,
        offset: 0,
      } as Parameters<OrdersService['listOrders']>[1],
      this.orderScope(scope),
    );
    return {
      ...(matchedCustomer ? { customer: matchedCustomer } : {}),
      total: result.count,
      showing: result.rows.length,
      orders: (result.rows as Row[]).map((o) => this.orderRow(o)),
    };
  }

  private async getOrder(args: Row, scope: RecordsScope) {
    let id = typeof args.orderId === 'string' ? args.orderId : undefined;
    if (!id && typeof args.orderNumber === 'string') {
      const text = orderNumberText(args.orderNumber);
      const found = await this.orders.listOrders(
        scope.companyId,
        {
          storeId: scope.storeId,
          search: text,
          limit: 5,
          offset: 0,
        } as Parameters<OrdersService['listOrders']>[1],
        this.orderScope(scope),
      );
      const rows = found.rows as Row[];
      // An exact number first ("1043" matches ORD-001043, not ORD-010430).
      const digits = text.replace(/\D/g, '');
      const exact = rows.find((r) => {
        const n = String(r.orderNumber ?? '');
        return (
          n.toLowerCase() === text.toLowerCase() ||
          (digits !== '' &&
            samePrefix(text, n, ['order', 'orders', 'no']) &&
            n.replace(/\D/g, '').replace(/^0+/, '') ===
              digits.replace(/^0+/, ''))
        );
      });
      // A quote's or invoice's number is never taken for an order's.
      const fallback = samePrefix(text, String(rows[0]?.orderNumber ?? ''), [
        'order',
        'orders',
        'no',
      ])
        ? rows[0]
        : undefined;
      id = String((exact ?? fallback)?.id ?? '');
      if (!id) return { found: false, note: `No order matches "${text}".` };
    }
    if (!id) return { error: 'Give an order number or id.' };
    try {
      const o = (await this.orders.getOrder(
        scope.companyId,
        id,
        this.orderScope(scope),
      )) as unknown as Row;
      const items = ((o.items as Row[]) ?? []).map((i) => ({
        name: i.name,
        variant: i.variantTitle ?? i.variantName ?? undefined,
        quantity: num(i.quantity),
        unitPrice: num(i.unitPrice),
        lineTotal: num(i.lineTotal),
      }));
      // Newest first, whatever order they come in: older entries describe
      // the order as it was then (an earlier total, an earlier balance).
      const events = [...((o.events as Row[]) ?? [])]
        .sort((a, b) =>
          String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
        )
        .slice(0, 8)
        .map((e) => pick(e, ['type', 'message', 'actorName', 'createdAt']));
      // Paid so far, like the order page's Payments card: its succeeded
      // payments (amountMinor is kobo).
      const [paidRow] = await this.db
        .select({
          paidMinor: sql<string>`coalesce(sum(${paymentsTable.amountMinor}) filter (where ${paymentsTable.status} = 'succeeded'), 0)`,
          pendingTransfers: sql<number>`count(*) filter (where ${paymentsTable.status} = 'pending' and ${paymentsTable.method} = 'bank_transfer')::int`,
        })
        .from(paymentsTable)
        .where(
          and(
            eq(paymentsTable.companyId, scope.companyId),
            eq(paymentsTable.orderId, id),
          ),
        )
        .execute();
      const paid = fromMinor(paidRow?.paidMinor ?? 0) ?? 0;
      const total = num(o.total) ?? 0;
      const customer = o.customer as Row | null | undefined;
      return {
        found: true,
        ...this.orderRow(o),
        subtotal: num(o.subtotal),
        discount: num(o.discountTotal),
        shipping: num(o.shippingTotal),
        tax: num(o.taxTotal),
        paid,
        balance: Math.max(Math.round((total - paid) * 100) / 100, 0),
        bankTransfersAwaitingReview: paidRow?.pendingTransfers ?? 0,
        fulfillmentModel: o.fulfillmentModel,
        deliveryMethod: o.deliveryMethodType ?? null,
        shippingMethod: o.shippingMethodLabel ?? null,
        soldFrom: o.originLocationName ?? null,
        stockHeld: o.stockHeld ?? undefined,
        customer: customer
          ? {
              name: customer.displayName,
              email: customer.email ?? null,
              phone: customer.phone ?? null,
              link: `/customers/${String(customer.id)}`,
            }
          : null,
        items,
        history: events,
      };
    } catch {
      return {
        found: false,
        note: 'That order is not in this store, or not at a location you work at.',
      };
    }
  }

  private async findCustomers(
    search: string,
    scope: RecordsScope,
    limit?: unknown,
  ) {
    const s = search.trim();
    if (!s) return { customers: [] as Row[] };
    const result = (await this.adminCustomers.listPeople(scope.companyId, {
      storeId: scope.storeId,
      search: s,
      type: 'customer',
      limit: limitOf(limit),
      offset: 0,
    } as Parameters<AdminCustomersService['listPeople']>[1])) as unknown as {
      rows?: Row[];
      items?: Row[];
      data?: Row[];
      count?: number;
      total?: number;
    };
    const rows = result.rows ?? result.items ?? result.data ?? [];
    return {
      total: result.count ?? result.total ?? rows.length,
      customers: rows.map((c) => ({
        id: c.id,
        name:
          c.displayName ??
          ([c.firstName, c.lastName].filter(Boolean).join(' ') ||
            c.email ||
            'Customer'),
        link: `/customers/${String(c.id)}`,
        email: c.email ?? c.billingEmail ?? null,
        phone: c.phone ?? null,
        company: c.companyName ?? null,
      })),
    };
  }

  private async getCustomer(args: Row, scope: RecordsScope) {
    let id = typeof args.customerId === 'string' ? args.customerId : '';
    if (!id && typeof args.search === 'string') {
      const found = await this.findCustomers(args.search, scope, 3);
      if (found.customers.length > 1) {
        // Say who matched rather than guess between people.
        const exact = found.customers.find(
          (c) =>
            String(c.name).toLowerCase() ===
            args.search?.toString().trim().toLowerCase(),
        );
        if (!exact) return { found: false, matches: found.customers };
        id = String(exact.id);
      } else {
        id = String(found.customers[0]?.id ?? '');
      }
    }
    if (!id) return { found: false, note: 'No customer matches that.' };
    // Same company, enforced by the services themselves.
    const [owned] = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.id, id), eq(customers.companyId, scope.companyId)),
      )
      .limit(1)
      .execute();
    if (!owned) return { found: false, note: 'No such customer here.' };

    const [profile, summary] = await Promise.all([
      this.adminCustomers.getCustomer(scope.companyId, id) as Promise<unknown>,
      this.customerSummary.summary(this.actor(scope), id),
    ]);
    const p = (profile ?? {}) as Row;
    const s = summary as unknown as {
      orders: Row | null;
      invoices: Row | null;
      payments: Row | null;
      deal?: Row | null;
    };
    return {
      found: true,
      id,
      link: `/customers/${id}`,
      ...pick(p, [
        'displayName',
        'firstName',
        'lastName',
        'companyName',
        'billingEmail',
        'phone',
        'taxId',
        'marketingOptIn',
        'createdAt',
      ]),
      addresses: ((p.addresses as Row[]) ?? [])
        .slice(0, 3)
        .map((a) =>
          pick(a, [
            'label',
            'address1',
            'address2',
            'city',
            'state',
            'country',
            'isDefaultShipping',
            'isDefaultBilling',
          ]),
        ),
      orders: s.orders
        ? {
            count: s.orders.count,
            spent: fromMinor(s.orders.spentMinor),
            averageOrder: fromMinor(s.orders.avgOrderMinor),
            lastOrderAt: s.orders.lastOrderAt,
            currency: s.orders.currency,
            // Where their orders come from, and what they buy most.
            channels: this.majorise(s.orders.channels),
            topProducts: this.majorise(s.orders.topProducts),
            recent: ((s.orders.recent as Row[]) ?? []).slice(0, 5).map((o) => ({
              orderNumber: o.orderNumber,
              link: `/sales/orders/${String(o.id)}`,
              status: o.status,
              channel: o.channel,
              total: fromMinor(o.totalMinor),
              placedAt: o.createdAt,
            })),
          }
        : undefined,
      invoices: s.invoices
        ? {
            openCount: s.invoices.openCount,
            owes: fromMinor(s.invoices.owesMinor),
          }
        : undefined,
      recentPayments: s.payments
        ? ((s.payments.recent as Row[]) ?? []).slice(0, 5).map((pay) => ({
            amount: fromMinor(pay.amountMinor),
            method: pay.method ?? null,
            paidAt: pay.receivedAt ?? pay.createdAt ?? null,
          }))
        : undefined,
      nextDeal:
        s.deal === undefined
          ? undefined
          : s.deal
            ? {
                title: s.deal.title,
                stage: s.deal.stageName ?? null,
                value: fromMinor(s.deal.valueMinor),
                nextFollowUpAt: s.deal.nextFollowUpAt ?? null,
                link: `/sales/pipeline/${String(s.deal.id)}`,
              }
            : null,
    };
  }

  private async getQuotes(args: Row, scope: RecordsScope) {
    const status = typeof args.status === 'string' ? args.status : undefined;
    const [list, counts] = await Promise.all([
      this.quotes.findAll(scope.companyId, {
        storeId: scope.storeId,
        status: status as 'new',
        search: typeof args.search === 'string' ? args.search : undefined,
        limit: limitOf(args.limit),
        offset: 0,
      }),
      this.quotes.getStatusCounts(scope.companyId, scope.storeId),
    ]);
    return {
      counts,
      total: list.count,
      quotes: (list.rows as Row[]).map((q) => ({
        quoteNumber: q.quoteNumber,
        link: `/sales/rfqs/${String(q.id)}`,
        customer: q.customerName ?? q.customerEmail ?? null,
        status: q.status,
        // Quote totals are stored in naira despite the name.
        total: num(q.totalMinor),
        currency: q.currency,
        createdAt: q.createdAt,
        sentAt: q.sentAt ?? null,
        expiresAt: q.expiresAt ?? null,
        convertedOrderId: q.convertedOrderId ?? null,
      })),
    };
  }

  /**
   * One quote as its page shows it: the lines (name, quantity, price each,
   * or none yet), the discount, delivery and total, who it's for and
   * whether it has been sent. Every amount on a quote is in naira, despite
   * the column names.
   */
  private async getQuote(args: Row, scope: RecordsScope) {
    const ref = String(args.quote ?? args.quoteId ?? args.quoteNumber ?? '')
      .trim()
      .slice(0, 60);
    if (!ref) return { error: 'Give a quote number or id.' };
    let id = /^[0-9a-f-]{36}$/i.test(ref) ? ref : '';
    if (!id) {
      const list = await this.quotes.findAll(scope.companyId, {
        storeId: scope.storeId,
        search: ref,
        limit: 5,
        offset: 0,
      });
      const rows = list.rows as Row[];
      const digits = ref.replace(/\D/g, '').replace(/^0+/, '');
      const exact = rows.find((q) => {
        const n = String(q.quoteNumber ?? '');
        return (
          n.toLowerCase() === ref.toLowerCase() ||
          (digits !== '' &&
            samePrefix(ref, n, ['quote', 'quotes', 'rfq', 'no']) &&
            n.replace(/\D/g, '').replace(/^0+/, '') === digits)
        );
      });
      id = String(exact?.id ?? '');
      if (!id) return { found: false, note: `No quote matches "${ref}".` };
    }
    try {
      const q = (await this.quotes.findOne(scope.companyId, id)) as Row;
      if (q.storeId !== scope.storeId) {
        return { found: false, note: 'That quote is not in this store.' };
      }
      const items = ((q.items as Row[]) ?? []).map((i) => ({
        name: i.nameSnapshot,
        ...(i.variantId ? {} : { oneOff: true }),
        quantity: num(i.quantity),
        unitPrice: num(i.unitPriceMinor),
        lineTotal: i.unitPriceMinor === null ? null : num(i.lineTotalMinor),
      }));
      const percent = Number(q.discountPercent ?? 0);
      return {
        found: true,
        quoteNumber: q.quoteNumber,
        link: `/sales/rfqs/${String(q.id)}`,
        status: q.status,
        customer: q.customerName ?? null,
        email: q.customerEmail ?? null,
        currency: q.currency,
        items,
        unpriced: items.filter((i) => i.unitPrice === null).length,
        subtotal: num(q.subtotalMinor),
        discount: percent
          ? { percent, amount: num(q.discountMinor) }
          : num(q.discountMinor),
        delivery: num(q.shippingMinor),
        tax: num(q.taxMinor),
        total: num(q.totalMinor),
        createdAt: q.createdAt,
        sentAt: q.sentAt ?? null,
        expiresAt: q.expiresAt ?? null,
        convertedOrderId: q.convertedOrderId ?? null,
      };
    } catch {
      return { found: false, note: 'That quote is not in this store.' };
    }
  }

  private async getDispatches(args: Row, scope: RecordsScope) {
    const status =
      args.status === 'pending' ||
      args.status === 'dispatched' ||
      args.status === 'cancelled'
        ? args.status
        : undefined;
    const rows = (await this.dispatches.listDispatches(
      scope.companyId,
      scope.storeId,
      status,
    )) as unknown as Row[];
    return {
      total: rows.length,
      dispatches: rows.slice(0, LIMIT_MAX).map((r) => {
        const d = (r.dispatch as Row) ?? r;
        const o = (r.order as Row) ?? {};
        return {
          status: d.status,
          requestedAt: d.createdAt,
          dispatchedAt: d.dispatchedAt ?? null,
          note: d.note ?? null,
          orderNumber: o.orderNumber ?? r.orderNumber ?? null,
          orderLink: `/sales/orders/${String(d.orderId ?? o.id ?? '')}`,
        };
      }),
      link: '/inventory/dispatches',
    };
  }

  private async getReviews(args: Row, scope: RecordsScope) {
    const isApproved =
      args.status === 'pending'
        ? 'false'
        : args.status === 'approved'
          ? 'true'
          : undefined;
    const [list, counts] = await Promise.all([
      this.reviews.listReviews(scope.companyId, {
        storeId: scope.storeId,
        isApproved,
        limit: limitOf(args.limit),
        offset: 0,
      }),
      this.reviews.statusCounts(scope.companyId, { storeId: scope.storeId }),
    ]);
    const l = list as unknown as { items: Row[]; total: number };
    return {
      counts,
      total: l.total,
      reviews: (l.items ?? []).map((r) =>
        pick(r, [
          'rating',
          'title',
          'review',
          'body',
          'authorName',
          'isApproved',
          'productId',
          'createdAt',
        ]),
      ),
      link: '/reviews',
    };
  }

  private async getPaymentLinks(scope: RecordsScope) {
    const rows = (await this.paymentLinks.list(
      scope.companyId,
      scope.storeId,
    )) as unknown as Row[];
    return {
      total: rows.length,
      paymentLinks: rows.slice(0, LIMIT_MAX).map((l) => ({
        title: l.title,
        amount: fromMinor(l.amountMinor),
        currency: l.currency,
        status: l.status,
        used: l.usedCount,
        maxUses: l.maxUses ?? null,
        expiresAt: l.expiresAt ?? null,
        payUrl: l.payUrl ?? null,
        createdAt: l.createdAt,
      })),
      link: '/sales/payment-links',
    };
  }

  private async getContactMessages(args: Row, scope: RecordsScope) {
    const status =
      args.status === 'new' ||
      args.status === 'read' ||
      args.status === 'archived' ||
      args.status === 'spam'
        ? args.status
        : undefined;
    const result = (await this.mail.listContactMessages(scope.companyId, {
      storeId: scope.storeId,
      status,
      page: 1,
      limit: limitOf(args.limit),
    })) as unknown as {
      data?: Row[];
      rows?: Row[];
      items?: Row[];
      total?: number;
      count?: number;
    };
    const rows = result.data ?? result.rows ?? result.items ?? [];
    return {
      total: result.total ?? result.count ?? rows.length,
      messages: rows.map((m) => ({
        from: m.name,
        email: m.email,
        phone: m.phone ?? null,
        subject: m.subject ?? null,
        message: typeof m.message === 'string' ? m.message.slice(0, 400) : null,
        status: m.status,
        receivedAt: m.createdAt,
        link: `/contact-emails/${String(m.id)}`,
      })),
    };
  }

  private async getFollowUps(args: Row, scope: RecordsScope) {
    const tab =
      args.tab === 'upcoming' || args.tab === 'done' ? args.tab : 'due';
    const whose =
      args.whose === 'mine' || args.whose === 'everyone'
        ? args.whose
        : undefined;
    const result = (await this.followUps.list(this.actor(scope), {
      tab,
      storeId: scope.storeId,
      whose,
      limit: limitOf(args.limit),
      offset: 0,
    })) as unknown as Row;
    const list = (result.followUps as Row[]) ?? [];
    return {
      tab,
      counts: result.counts ?? undefined,
      today: result.today ?? undefined,
      followUps: list.map((f) => ({
        when: followUpWhen(f.dueAt, result.today),
        deal: f.dealTitle,
        link: `/sales/pipeline/${String(f.dealId)}`,
        customer: f.customerName ?? null,
        nextStep: f.body ?? null,
        dueAt: f.dueAt ?? null,
        doneAt: f.doneAt ?? null,
        stage: f.stageName ?? null,
        whose: (f.whose as Row | undefined)?.name ?? f.whoseName ?? null,
      })),
    };
  }

  private async getPayoutWallet(
    args: Row,
    scope: RecordsScope,
    range: (preset?: string) => Range,
  ) {
    const r =
      typeof args.range === 'string' && RANGES.includes(args.range)
        ? range(args.range)
        : null;
    const overview = (await this.wallet.overview(
      scope.companyId,
      r ? { from: day(r.from), to: day(r.to) } : {},
    )) as unknown as Row;
    return { ...(this.majorise(overview) as Row), link: '/wallet' };
  }

  private async getPlugins(scope: RecordsScope) {
    const plugins = (await this.companySettings.getPluginsWithUsage(
      scope.companyId,
    )) as unknown as Row[];
    return {
      plugins: plugins.map((p) =>
        pick(p, ['key', 'label', 'enabled', 'requiresAddon']),
      ),
      link: '/plugins',
    };
  }

  // The Analytics pages' plan rule: the headline numbers are on every
  // plan with basic analytics, the rest needs full analytics.
  private async getWebsiteTraffic(
    args: Row,
    scope: RecordsScope,
    helpers: RecordsHelpers,
  ) {
    const all = ['overview', 'top_pages', 'sources', 'funnel', 'live'];
    const parts = Array.isArray(args.parts)
      ? (args.parts as string[]).filter((p) => all.includes(p))
      : all;
    const [basic, deep] = await Promise.all([
      helpers.planAllows('analyticsBasic'),
      helpers.planAllows('analyticsDeep'),
    ]);
    if (!basic) {
      return { error: "The store's plan doesn't include website analytics." };
    }
    const { from, to } =
      typeof args.range === 'string' && RANGES.includes(args.range)
        ? helpers.range(args.range)
        : helpers.range('7d');
    const base = {
      companyId: scope.companyId,
      storeId: scope.storeId,
      from,
      to,
    };
    const out: Row = {
      period: { from: day(from), to: day(to) },
      link: '/analytics',
    };
    const needsDeep = 'Needs a plan with full analytics.';
    const jobs: Promise<void>[] = [];
    if (parts.includes('overview')) {
      jobs.push(
        this.websiteAnalytics.overview(base).then((v) => {
          out.overview = numerify(v);
        }),
      );
    }
    const deepPart = (key: string, load: () => Promise<unknown>) => {
      if (!parts.includes(key)) return;
      if (!deep) {
        out[key] = needsDeep;
        return;
      }
      jobs.push(
        load().then((v) => {
          out[key] = numerify(v);
        }),
      );
    };
    deepPart('top_pages', () =>
      this.websiteAnalytics.topPages({ ...base, limit: 10 }),
    );
    deepPart('sources', () =>
      this.websiteAnalytics.trafficSources({ ...base, limit: 10 }),
    );
    deepPart('funnel', () => this.websiteAnalytics.conversionFunnel(base));
    deepPart('live', () =>
      this.websiteAnalytics.live({
        companyId: scope.companyId,
        storeId: scope.storeId,
      }),
    );
    await Promise.all(jobs);
    return out;
  }

  // Counted like the Home dashboard's sales (DashboardCommerceAnalytics):
  // fulfilled orders, dated by when they were fulfilled. order.total is
  // naira in a numeric column.
  private async getSalesByLocation(
    args: Row,
    scope: RecordsScope,
    range: (preset?: string) => Range,
  ) {
    const { from, to } =
      typeof args.range === 'string' && RANGES.includes(args.range)
        ? range(args.range)
        : range('30d');
    const effectiveTs = sql`coalesce(${ordersTable.fulfilledAt}, ${ordersTable.createdAt})`;
    const rows = await this.db
      .select({
        locationId: ordersTable.originInventoryLocationId,
        location: inventoryLocations.name,
        type: inventoryLocations.type,
        orders: sql<number>`count(*)::int`,
        revenue: sql<string>`coalesce(sum(${ordersTable.total}), 0)`,
      })
      .from(ordersTable)
      .leftJoin(
        inventoryLocations,
        eq(inventoryLocations.id, ordersTable.originInventoryLocationId),
      )
      .where(
        and(
          eq(ordersTable.companyId, scope.companyId),
          eq(ordersTable.storeId, scope.storeId),
          eq(ordersTable.status, 'fulfilled'),
          gte(effectiveTs, from),
          lt(effectiveTs, to),
        ),
      )
      .groupBy(
        ordersTable.originInventoryLocationId,
        inventoryLocations.name,
        inventoryLocations.type,
      )
      .execute();
    const locations = rows
      .map((r) => ({
        location: r.location ?? 'No location (older or online orders)',
        type: r.type ?? null,
        orders: Number(r.orders),
        revenue: Number(r.revenue),
      }))
      .sort((a, b) => b.revenue - a.revenue);
    return {
      period: { from: day(from), to: day(to) },
      total: {
        orders: locations.reduce((n, l) => n + l.orders, 0),
        revenue: locations.reduce((n, l) => n + l.revenue, 0),
      },
      locations,
    };
  }

  /** Every *Minor amount in a wallet payload as currency (they're true kobo). */
  private majorise(value: unknown): unknown {
    if (Array.isArray(value))
      return value.slice(0, LIMIT_MAX).map((v) => this.majorise(v));
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      return Object.fromEntries(
        Object.entries(value as Row).map(([k, v]) =>
          k.endsWith('Minor')
            ? [k.slice(0, -5), fromMinor(v)]
            : [k, this.majorise(v)],
        ),
      );
    }
    return value;
  }
}
