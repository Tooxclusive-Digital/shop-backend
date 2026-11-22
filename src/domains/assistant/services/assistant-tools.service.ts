import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { Injectable } from '@nestjs/common';
import { resolvePreset, Preset } from 'src/infrastructure/utils/resolve-preset';
import { DashboardCommerceAnalyticsService } from 'src/domains/analytics/services/dashboard-commerce-analytics.service';
import { DashboardExtendedAnalyticsService } from 'src/domains/analytics/services/dashboard-extended-analytics.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { BillingSummaryService } from 'src/domains/subscriptions/services/billing-summary.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CampaignService } from 'src/domains/campaigns/services/campaigns.service';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import { TaxService } from 'src/domains/billing/tax/tax.service';
import { ProductContentGenerationService } from './product-content-generation.service';
import { SeoGenerationService } from './seo-generation.service';
import { AssistantBusinessService } from './assistant-business.service';
import { AssistantActionsService } from '../actions/assistant-actions.service';
import { AssistantRecordsService } from './assistant-records.service';
import {
  REPORT_RANGES,
  REPORT_ROWS_DEFAULT,
  REPORT_ROWS_MAX,
  rawReport,
} from './assistant-reports';
import { ReportRunnerService } from 'src/domains/reports/services/report-runner.service';
import { canRunReport, findReport } from 'src/domains/reports/report-registry';
import {
  resolveDateRange,
  type ReportDatePreset,
} from 'src/domains/reports/report-date-range';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';
import { paymentMethodLabel } from 'src/domains/billing/payment/payment-method-label';

// Every tool call is scoped by companyId/storeId taken from the
// AUTHENTICATED request, never from model-supplied arguments — see
// AssistantChatService.chat(), which always overrides these two fields
// before dispatching to a tool, so a prompt-injected message can never read
// another company's data.
export type ToolScope = {
  companyId: string;
  storeId: string;
  /** Which client is asking: the web admin or the app. */
  channel?: 'web' | 'mobile';
  /** The person's permissions, for tools checked per item (run_report).
   * From the signed turn context; without them those tools refuse. */
  permissions?: string[];
  /** The person asking, from the signed turn context: order tools see
   * only their locations' orders, like the Orders page. */
  userId?: string;
  /** This turn, from the signed turn context: the changes it proposes
   * are filed under it (AssistantActionsService). */
  turnId?: string;
};

// The periods the tools accept. The tool definitions, as the model reads
// them, are shop-ai's (src/domains/assistant/assistant.tools.ts there) and
// offer the same list; this service runs the tools a turn's role allows
// (assistant-tool-access.ts).
const RANGE_PRESETS: Preset[] = [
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

@Injectable()
export class AssistantToolsService {
  constructor(
    private readonly commerceAnalytics: DashboardCommerceAnalyticsService,
    private readonly extendedAnalytics: DashboardExtendedAnalyticsService,
    private readonly inventoryStock: InventoryStockService,
    private readonly inventoryTransfers: InventoryTransfersService,
    private readonly billingSummary: BillingSummaryService,
    private readonly invoiceService: InvoiceService,
    private readonly abandonedCart: AbandonedCartService,
    private readonly loyalty: LoyaltyService,
    private readonly campaigns: CampaignService,
    private readonly adminCustomers: AdminCustomersService,
    private readonly productContent: ProductContentGenerationService,
    private readonly seoGeneration: SeoGenerationService,
    private readonly products: ProductsService,
    private readonly discountCodes: DiscountCodesService,
    private readonly shippingOptions: ShippingOptionsService,
    private readonly tax: TaxService,
    private readonly storeCredit: StoreCreditService,
    private readonly business: AssistantBusinessService,
    private readonly reportRunner: ReportRunnerService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly records: AssistantRecordsService,
    private readonly actions: AssistantActionsService,
  ) {}

  // Mobile app callers get app-specific steps where they exist; web-only
  // flows come back flagged so the model says so plainly instead of
  // narrating dashboard clicks inside the app.
  // The same plan rule as PlanGuard: a usable subscription, and the
  // feature on the plan (a trial gets everything).
  private async planAllows(
    companyId: string,
    feature: PlanFeatureKey,
  ): Promise<boolean> {
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub || !isSubscriptionUsable(sub)) return false;
    if (sub.status === 'trialing') return true;
    return planHasFeature(sub.plan?.name, feature);
  }

  /**
   * Products with options get their variants listed (id, title, SKU, price),
   * so an order, quote or price change can name "Queen" by its variantId.
   * The product list has none of them.
   */
  private async withVariants(companyId: string, rows: unknown) {
    type Item = { id?: string; variantCount?: number } & Record<
      string,
      unknown
    >;
    const items: Item[] | undefined = Array.isArray(rows)
      ? (rows as Item[])
      : ((rows as { items?: Item[] } | null)?.items ?? undefined);
    if (!items?.length) return rows;
    const ids = items
      .filter((i) => i.id && Number(i.variantCount ?? 0) > 1)
      .map((i) => String(i.id));
    if (!ids.length) return rows;
    const variants = (await this.business.variantsOf(companyId, ids)) ?? [];
    const byProduct = new Map<string, unknown[]>();
    for (const v of variants) {
      const list = byProduct.get(v.productId) ?? [];
      if (list.length < 30) {
        list.push({
          variantId: v.variantId,
          title: v.title,
          sku: v.sku,
          price: v.price,
          ...(v.salePrice ? { salePrice: v.salePrice } : {}),
        });
      }
      byProduct.set(v.productId, list);
    }
    const withThem = items.map((i) =>
      i.id && byProduct.has(String(i.id))
        ? { ...i, variants: byProduct.get(String(i.id)) }
        : i,
    );
    return Array.isArray(rows)
      ? withThem
      : { ...(rows as object), items: withThem };
  }

  /**
   * Stock per variant at each of the store's locations (or the one named),
   * as the Inventory page shows each location. The overview reads one
   * location at a time and defaults to the warehouse, so stock held only at
   * a shop was invisible before. A search with the size or colour in it
   * ("Oak king bed in Queen") finds nothing as typed: it's tried again by
   * the product's name and narrowed to the variant asked for, so an item is
   * never reported missing because of how it was asked.
   */
  private async stockBySku(args: Record<string, unknown>, scope: ToolScope) {
    const limit = Math.min(Number(args.limit) || 20, 50);
    const all =
      (await this.business.stockLocations(scope.companyId, scope.storeId)) ??
      [];
    const want =
      typeof args.location === 'string'
        ? args.location.trim().toLowerCase()
        : '';
    const locations = want
      ? all.filter(
          (l) =>
            l.id === want ||
            l.name.toLowerCase().includes(want) ||
            want.includes(l.name.toLowerCase()),
        )
      : all;
    if (want && !locations.length) {
      return {
        error: `No location "${String(args.location)}". This store's are: ${all.map((l) => l.name).join(', ')}.`,
      };
    }
    type StockRow = { variantTitle?: string | null; sku?: string | null };
    const lookup = async (search: string): Promise<StockRow[]> => {
      // No locations known: the overview's own default, as before.
      const targets = locations.length ? locations : [null];
      const per = await Promise.all(
        targets.map((l) =>
          this.inventoryStock.getInventoryOverview(scope.companyId, {
            storeId: scope.storeId,
            ...(l ? { locationId: l.id } : {}),
            search: search || undefined,
            limit,
          }),
        ),
      );
      return per.flat() as StockRow[];
    };

    const search = typeof args.search === 'string' ? args.search.trim() : '';
    let rows = await lookup(search);
    let note: string | undefined;
    if (!rows.length && search) {
      const words = search.split(/\s+/);
      const filler = new Set([
        'in',
        'the',
        'size',
        'colour',
        'color',
        'of',
        'a',
        '-',
        '/',
      ]);
      for (let n = words.length - 1; n >= 1 && !rows.length; n--) {
        const name = words.slice(0, n).join(' ');
        const found = await lookup(name);
        if (!found.length) continue;
        const rest = words
          .slice(n)
          .map((w) => w.toLowerCase())
          .filter((w) => !filler.has(w));
        const narrowed = rest.length
          ? found.filter((r) =>
              rest.some((w) =>
                `${r.variantTitle ?? ''} ${r.sku ?? ''}`
                  .toLowerCase()
                  .includes(w),
              ),
            )
          : found;
        rows = narrowed.length ? narrowed : found;
        note = narrowed.length
          ? `Nothing matched "${search}" as typed; found by the product's name "${name}"${rest.length ? `, narrowed to ${rest.join(' ')}` : ''}.`
          : `Nothing matched "${search}" as typed; these are all of "${name}"'s variants.`;
      }
    }
    return {
      locations: locations.map((l) => l.name),
      ...(note ? { note } : {}),
      rows,
    };
  }

  private async runReport(args: Record<string, unknown>, scope: ToolScope) {
    const definition = findReport(String(args.report ?? ''));
    if (!definition || definition.available === false) {
      return { error: `There's no report called "${String(args.report)}".` };
    }
    if (!scope.permissions || !canRunReport(scope.permissions, definition)) {
      return { error: "This person's role doesn't include this report." };
    }
    if (!(await this.planAllows(scope.companyId, 'revenueReports'))) {
      return {
        error:
          'Reports are part of a higher plan than this store is on. The Reports page shows what each plan includes.',
        page: '/billing/plans',
      };
    }

    let from: string | undefined;
    let to: string | undefined;
    if (definition.kind === 'period') {
      const isDate = (v: unknown) =>
        typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
      try {
        const range =
          isDate(args.from) && isDate(args.to)
            ? resolveDateRange('custom', {
                from: String(args.from),
                to: String(args.to),
              })
            : resolveDateRange(
                REPORT_RANGES.includes(args.range as ReportDatePreset)
                  ? (args.range as ReportDatePreset)
                  : 'this_month',
              );
        from = range.from.toISOString();
        to = range.to.toISOString();
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'Bad dates.' };
      }
    }

    // A location by name, for reports that filter by one.
    let locationId: string | undefined;
    let locationNote: string | undefined;
    if (args.location) {
      const name = String(args.location);
      if (!definition.filters?.includes('locationId')) {
        locationNote = `This report covers every location; it can't be filtered to ${name}.`;
      } else {
        locationId = await this.business.locationIdByName(
          scope.companyId,
          scope.storeId,
          name,
        );
        if (!locationId) {
          return { error: `This store has no location called "${name}".` };
        }
      }
    }

    const limit =
      typeof args.limit === 'number' && args.limit > 0
        ? Math.min(args.limit, REPORT_ROWS_MAX)
        : REPORT_ROWS_DEFAULT;

    const data = await this.reportRunner.data({
      companyId: scope.companyId,
      reportKey: definition.key,
      from,
      to,
      storeId: scope.storeId,
      locationId,
    });
    // As it ran: shop-ai lays it out for the model.
    return {
      rawReport: rawReport(definition, data, limit),
      ...(locationNote ? { note: locationNote } : {}),
    };
  }

  private toRange(range?: string) {
    const preset = RANGE_PRESETS.includes(range as Preset)
      ? (range as Preset)
      : '7d';
    const { from, to } = resolvePreset(preset);
    return { from, to };
  }

  // The "Minor" suffix is NOT a reliable signal in this codebase — some
  // fields genuinely are minor-unit (kobo) values despite the name being
  // correct (grossSalesCards' grossSalesMinor, payments.amountMinor), while
  // others are mislabeled and already hold a real major-unit naira amount
  // (orders.total → recentOrders' totalMinor and cards' totalSalesMinor;
  // orderItems.lineTotal → topSellingProducts' revenueMinor). Each field is
  // normalized individually below to whatever is actually true for it, so
  // the model never has to guess and never sees a "Minor" name to trip over.
  private renameKey<T extends Record<string, unknown>>(
    obj: T,
    from: string,
    to: string,
  ): T {
    if (!(from in obj)) return obj;
    const { [from]: value, ...rest } = obj as Record<string, unknown>;
    return { ...rest, [to]: value } as T;
  }

  private divideAndRenameKey<T extends Record<string, unknown>>(
    obj: T,
    from: string,
    to: string,
  ): T {
    if (!(from in obj)) return obj;
    const { [from]: value, ...rest } = obj as Record<string, unknown>;
    // Postgres returns big sums as text ("84360000"); a number-only check
    // let those through undivided, so kobo showed as naira, 100x too big
    // (top customers, 2026-11-17).
    const amount =
      typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value))
        ? Number(value)
        : value;
    return {
      ...rest,
      [to]: typeof amount === 'number' ? amount / 100 : amount,
    } as T;
  }

  // For rows coming from recentOrders/cards/topSellingProducts — these
  // "Minor" fields are mislabeled and already major-unit, so only rename.
  // Also strips imageUrl from any itemsPreview — Zuri only ever produces
  // text, so image URLs are pure wasted tokens/latency with zero payoff.
  private fixOrderAmountFields<T extends Record<string, unknown>>(
    row: T | null | undefined,
  ): T | null | undefined {
    if (row == null) return row;
    let out = row;
    out = this.renameKey(out, 'totalMinor', 'total');
    out = this.renameKey(out, 'totalSalesMinor', 'totalSales');
    out = this.renameKey(out, 'revenueMinor', 'revenue');

    const itemsPreview = out.itemsPreview as
      | Record<string, unknown>[]
      | undefined;
    if (Array.isArray(itemsPreview)) {
      out = {
        ...out,
        itemsPreview: itemsPreview.map((item) => {
          const { imageUrl: _imageUrl, ...rest } = item;
          return rest;
        }),
      };
    }

    return out;
  }

  // grossSalesCards()'s grossSalesMinor is a genuine minor-unit (kobo)
  // value (coalesce(subtotalMinor, subtotal*100)) — divide, don't just
  // rename. It also appears nested inside deltas.grossSalesMinor
  // ({current, previous, change, changePct}) — every numeric field in that
  // delta needs the same /100 treatment, not just the top-level value.
  private fixGrossSalesCard<T extends Record<string, unknown>>(
    row: T | null | undefined,
  ): T | null | undefined {
    if (row == null) return row;
    let out = this.divideAndRenameKey(row, 'grossSalesMinor', 'grossSales');

    const deltas = out.deltas as Record<string, unknown> | undefined;
    if (deltas && 'grossSalesMinor' in deltas) {
      const delta = deltas.grossSalesMinor as Record<string, unknown>;
      const fixedDelta = {
        ...delta,
        current:
          typeof delta.current === 'number'
            ? delta.current / 100
            : delta.current,
        previous:
          typeof delta.previous === 'number'
            ? delta.previous / 100
            : delta.previous,
        change:
          typeof delta.change === 'number' ? delta.change / 100 : delta.change,
      };
      const restDeltas = { ...deltas };
      delete restDeltas.grossSalesMinor;
      out = { ...out, deltas: { ...restDeltas, grossSales: fixedDelta } };
    }

    return out;
  }

  private normalizePayment(
    payment: Record<string, unknown> | null | undefined,
  ) {
    if (payment == null) return payment;
    const { amountMinor, ...rest } = payment;
    return {
      ...rest,
      ...(typeof rest.method === 'string'
        ? { method: paymentMethodLabel(rest.method) }
        : {}),
      amount: typeof amountMinor === 'number' ? amountMinor / 100 : amountMinor,
    };
  }

  async runTool(
    name: string,
    args: Record<string, unknown>,
    scope: ToolScope,
  ): Promise<unknown> {
    // A change: prepared and saved as a card, never made here.
    if (this.actions.handles(name)) {
      return this.actions.propose(name, args, scope);
    }
    switch (name) {
      case 'get_store_overview': {
        const { from, to } = this.toRange(args.range as string);
        const overview = await this.commerceAnalytics.overview({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return {
          ...overview,
          grossCards: this.fixGrossSalesCard(
            overview.grossCards as unknown as Record<string, unknown>,
          ),
          recentOrders: (
            overview.recentOrders as Record<string, unknown>[]
          )?.map((o) => this.fixOrderAmountFields(o)),
          latestPayments: (
            overview.latestPayments as Record<string, unknown>[]
          )?.map((p) => this.normalizePayment(p)),
          topProducts: (overview.topProducts as Record<string, unknown>[])?.map(
            (p) => this.fixOrderAmountFields(p),
          ),
        };
      }

      case 'get_recent_orders': {
        const { from, to } = this.toRange(args.range as string);
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;
        const orders = await this.commerceAnalytics.recentOrders({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
          limit,
        });

        const rows = (orders as unknown as Record<string, unknown>[]).map((o) =>
          this.fixOrderAmountFields(o),
        );
        if (rows.length > 0) return rows;
        // Nothing in that period: the nearest answer is the latest orders,
        // whenever they were ("my latest orders" came back empty on a
        // one-day range).
        const latest = await this.records.run('find_orders', { limit }, scope, {
          range: (preset) => this.toRange(preset),
          planAllows: (feature) => this.planAllows(scope.companyId, feature),
        });
        return {
          note: 'No orders in that period. These are the latest orders, from any date.',
          latest,
        };
      }

      case 'get_sales_summary': {
        const { from, to } = this.toRange(args.range as string);
        const cards = await this.commerceAnalytics.grossSalesCards({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return this.fixGrossSalesCard(
          cards as unknown as Record<string, unknown>,
        );
      }

      case 'get_low_stock_items': {
        return this.inventoryStock.getLowStockItems(
          scope.companyId,
          scope.storeId,
        );
      }

      case 'get_billing_summary': {
        return this.billingSummary.get(scope.companyId);
      }

      case 'get_recent_payments': {
        const { from, to } = this.toRange(args.range as string);
        const payments = await this.commerceAnalytics.latestPayments({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return (payments as unknown as Record<string, unknown>[]).map((p) =>
          this.normalizePayment(p),
        );
      }

      case 'get_invoice_status_summary': {
        const summary = await this.invoiceService.getInvoiceStatusSummary(
          scope.companyId,
          { storeId: scope.storeId },
        );

        const fixEntry = (entry: Record<string, unknown>) =>
          this.divideAndRenameKey(
            entry,
            'outstandingBalanceMinor',
            'outstandingBalance',
          );

        const byStatus: Record<string, unknown> = {};
        for (const [status, entry] of Object.entries(summary.byStatus)) {
          byStatus[status] = fixEntry(entry as Record<string, unknown>);
        }

        return {
          byStatus,
          unpaid: fixEntry(summary.unpaid as Record<string, unknown>),
        };
      }

      case 'get_invoices': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const { rows } = await this.invoiceService.listInvoices(
          scope.companyId,
          {
            storeId: scope.storeId,
            status: args.status as string | undefined,
            limit,
            offset: 0,
          },
        );

        return rows.map((row) => {
          const r = row as unknown as Record<string, unknown>;
          const customerSnapshot = r.customerSnapshot as
            | Record<string, unknown>
            | null
            | undefined;
          const meta = r.meta as Record<string, unknown> | null | undefined;

          const raw: Record<string, unknown> = {
            id: r.id,
            invoiceNumber: r.number,
            status: r.status,
            orderId: r.orderId,
            orderNumber: meta?.orderNumber ?? null,
            customerName: customerSnapshot?.name ?? null,
            dueAt: r.dueAt,
            issuedAt: r.issuedAt,
            createdAt: r.createdAt,
            totalMinor: r.totalMinor,
            paidMinor: r.paidMinor,
            balanceMinor: r.balanceMinor,
          };

          let out = this.divideAndRenameKey(raw, 'totalMinor', 'total');
          out = this.divideAndRenameKey(out, 'paidMinor', 'paid');
          out = this.divideAndRenameKey(
            out,
            'balanceMinor',
            'outstandingBalance',
          );
          return out;
        });
      }

      case 'get_fulfillment_stats': {
        const { from, to } = this.toRange(args.range as string);
        return this.extendedAnalytics.fulfillmentStats({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });
      }

      case 'get_top_customers': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        // A period ranks by what customers bought in it: the Sales by
        // Customer report, with its own permission and plan checks. If
        // those refuse, fall through to all-time and say so.
        let periodNote: string | undefined;
        if (args.range && args.range !== 'all_time') {
          const report = (await this.runReport(
            { report: 'sales_by_customer', range: args.range, limit },
            scope,
          )) as Record<string, unknown>;
          if (!report.error) return report;
          periodNote = `A ranking for that period isn't available to this person (${String(report.error)}); these are all-time figures.`;
        }

        const rows = await this.adminCustomers.getTopSpendingCustomers(
          scope.companyId,
          { storeId: scope.storeId, limit },
        );

        // Labelled, so the model can't present all-time spend as "this
        // month" when that's what was asked (it did, 2026-11-17).
        return {
          period: 'all_time',
          note:
            periodNote ??
            'Lifetime spend and orders since each customer joined. NOT a date range: if a period was asked for, say these are all-time figures.',
          // Ranking only: contact details invited the model to pad
          // answers with phone numbers and emails nobody asked for.
          customers: (rows as unknown as Record<string, unknown>[]).map(
            ({ billingEmail: _email, phone: _phone, ...ranked }) =>
              this.divideAndRenameKey(ranked, 'totalSpendMinor', 'totalSpend'),
          ),
        };
      }

      case 'get_new_vs_returning_customers': {
        const { from, to } = this.toRange(args.range as string);
        const rows = await this.extendedAnalytics.newVsReturning({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        // newRevenue/returningRevenue are genuine minor-unit sums (summed
        // from orders.totalMinor) — divide, don't just rename.
        return (rows as unknown as Record<string, unknown>[]).map((row) => {
          let out = this.divideAndRenameKey(row, 'newRevenue', 'newRevenue');
          out = this.divideAndRenameKey(
            out,
            'returningRevenue',
            'returningRevenue',
          );
          return out;
        });
      }

      case 'get_orders_by_channel': {
        const { from, to } = this.toRange(args.range as string);
        const rows = await this.commerceAnalytics.ordersByChannelPie({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return (rows as unknown as Record<string, unknown>[]).map((row) =>
          this.divideAndRenameKey(row, 'revenueMinor', 'revenue'),
        );
      }

      case 'get_abandoned_carts': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const carts = await this.abandonedCart.listAbandonedCarts(
          scope.companyId,
          { limit, offset: 0, storeId: scope.storeId },
        );

        // carts.total is already a real major-unit currency value (unlike
        // the *Minor fields elsewhere) — no conversion needed, just pass
        // through as-is per each tool's own actual data shape.
        return carts;
      }

      case 'get_loyalty_summary': {
        const [settings, topCustomers] = await Promise.all([
          this.loyalty.getSettings(scope.companyId),
          this.loyalty.getTopCustomers(scope.companyId, 10),
        ]);

        return { settings, topCustomers };
      }

      case 'get_inventory_transfers': {
        return this.inventoryTransfers.listTransfers(
          scope.companyId,
          scope.storeId,
        );
      }

      case 'get_campaign_performance': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const { rows } = await this.campaigns.list(scope.companyId, {
          storeId: scope.storeId,
          limit,
        });

        return rows;
      }

      case 'get_products': {
        const limit = Math.min(Number(args.limit) || 20, 50);
        const status =
          args.status === 'active' ||
          args.status === 'draft' ||
          args.status === 'archived'
            ? args.status
            : 'all';

        const rows = await this.products.listProductsAdmin(scope.companyId, {
          storeId: scope.storeId,
          search: args.search ? String(args.search) : undefined,
          status,
          limit,
        });

        return this.withVariants(scope.companyId, rows);
      }

      case 'get_product_status_counts': {
        return this.products.getStatusCounts(scope.companyId, {
          storeId: scope.storeId,
        });
      }

      case 'get_stock_by_sku':
        return this.stockBySku(args, scope);

      case 'run_report':
        return this.runReport(args, scope);

      case 'get_business_profile':
        return this.business.businessProfile(scope.companyId);

      case 'get_locations':
        return this.business.locations(scope.companyId, scope.storeId);

      case 'get_team_members':
        return this.business.teamMembers(scope.companyId);

      case 'get_customer_store_credit': {
        return this.storeCredit.lookup(
          scope.companyId,
          scope.storeId,
          args.customer ? String(args.customer) : null,
          args.customer ? 5 : 10,
        );
      }

      case 'get_discount_codes': {
        return this.discountCodes.list(scope.companyId, scope.storeId, {
          status:
            args.status === 'active' || args.status === 'inactive'
              ? args.status
              : undefined,
          search: args.search ? String(args.search) : undefined,
        });
      }

      case 'get_shipping_options': {
        return this.shippingOptions.list(scope.companyId, scope.storeId);
      }

      case 'get_tax_rates': {
        return this.tax.list(scope.companyId, {
          active: args.activeOnly === true ? true : undefined,
          storeId: scope.storeId,
        });
      }

      case 'generate_product_copy': {
        const name = String(args.name ?? '').trim();
        if (!name) {
          return {
            error:
              'A product name is required to write copy. Ask the merchant which product this is for.',
          };
        }

        const generated = await this.productContent.generate({
          storeId: scope.storeId,
          name,
          description: args.description ? String(args.description) : undefined,
          categoryNames: Array.isArray(args.categoryNames)
            ? args.categoryNames.map((c) => String(c))
            : undefined,
        });

        // Flagged as a suggestion so the model never implies it saved
        // anything — these generators return text and write nothing.
        return {
          suggestion: true,
          savedToProduct: false,
          ...generated,
        };
      }

      case 'generate_seo_content': {
        const entityType = String(args.entityType ?? '');
        if (
          entityType !== 'product' &&
          entityType !== 'category' &&
          entityType !== 'blogPost'
        ) {
          return {
            error:
              'entityType must be one of product, category or blogPost. Ask the merchant what the SEO copy is for.',
          };
        }

        const generated = await this.seoGeneration.generate({
          entityType,
          storeId: scope.storeId,
          name: args.name ? String(args.name) : undefined,
          description: args.description ? String(args.description) : undefined,
          title: args.title ? String(args.title) : undefined,
          excerpt: args.excerpt ? String(args.excerpt) : undefined,
        });

        return {
          suggestion: true,
          savedToPage: false,
          ...generated,
        };
      }

      default:
        if (this.records.handles(name)) {
          return this.records.run(name, args, scope, {
            range: (preset) => this.toRange(preset),
            planAllows: (feature) => this.planAllows(scope.companyId, feature),
          });
        }
        return { error: `Unknown tool: ${name}` };
    }
  }
}
