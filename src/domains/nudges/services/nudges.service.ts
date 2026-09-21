import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  carts,
  invoices,
  nudges,
  orderDispatches,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { DashboardExtendedAnalyticsService } from 'src/domains/analytics/services/dashboard-extended-analytics.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';
import type { PluginKey } from 'src/domains/company-settings/plugins.registry';
import type { NudgeType } from 'src/infrastructure/drizzle/schema/nudges/nudges.schema';

// Each nudge type requires the viewer to both (a) belong to a company whose
// plan includes the relevant feature, and (b) personally hold the
// permission to act on what the nudge is about — a nudge is worthless (and
// actively confusing) if the viewer can't reach the screen it links to.
//
// pluginKey is a third, independent gate: a plan feature says the company
// COULD use this; the plugin says whether they actually turned it on. A
// merchant who switched invoicing or abandoned-cart recovery off in
// Plugins has deliberately opted out of the thing the nudge is about, so
// nudging them toward it anyway is the exact wall-of-features-nobody-
// wanted problem plugins exist to solve, just moved into a notification.
// Not every nudge type has one — low_stock_top_seller and
// dispatch_backlog aren't plugin-gated features on their own terms.
const NUDGE_REQUIREMENTS: Record<
  NudgeType,
  { planFeature?: PlanFeatureKey; pluginKey?: PluginKey; permission: string }
> = {
  abandoned_cart_value: {
    planFeature: 'abandonedCarts',
    pluginKey: 'abandoned_carts',
    permission: 'orders.read',
  },
  low_stock_top_seller: { permission: 'inventory.read' },
  dispatch_backlog: {
    planFeature: 'dispatch',
    permission: 'inventory.dispatches.read',
  },
  invoice_overdue: {
    planFeature: 'invoicing',
    pluginKey: 'invoicing',
    permission: 'billing.invoices.read',
  },
};

type NudgeCandidate = {
  companyId: string;
  storeId: string;
  type: NudgeType;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  data: Record<string, unknown>;
  periodKey: string;
  expiresAt: Date;
};

// Thresholds — tune once real usage data comes in.
const ABANDONED_CART_WINDOW_DAYS = 7;
const TOP_SELLER_LOOKBACK_DAYS = 30;
const TOP_SELLER_LIMIT = 10;
const DISPATCH_STUCK_DAYS = 3;

// Safety-net TTL — independent of the cron re-running or a store falling
// out of scope. Superseding (below) is what normally retires a nudge; this
// is the fallback so nothing lingers forever if that doesn't happen.
const NUDGE_TTL_DAYS = 14;

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: currency || 'NGN',
      minimumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

// ISO week key, e.g. "2026-W29" — a nudge only regenerates once per period
// per (company, store, type), so re-running the cron daily doesn't spam.
function currentPeriodKey(): string {
  const now = new Date();
  const target = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      ((target.getTime() - firstThursday.getTime()) / 86400000 -
        3 +
        ((firstThursday.getUTCDay() + 6) % 7)) /
        7,
    );
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

@Injectable()
export class NudgesService {
  private readonly logger = new Logger(NudgesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly inventoryStock: InventoryStockService,
    private readonly extendedAnalytics: DashboardExtendedAnalyticsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  private async companyHasFeature(
    companyId: string,
    feature?: PlanFeatureKey,
  ): Promise<boolean> {
    if (!feature) return true;

    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub || !isSubscriptionUsable(sub)) return false;
    if (sub.status === 'trialing') return true;

    return planHasFeature(sub.plan?.name, feature);
  }

  // ── Active stores to evaluate ─────────────────────────────────────────────

  async getActiveStores(): Promise<
    Array<{
      id: string;
      companyId: string;
      name: string;
      currency: string | null;
    }>
  > {
    return this.db
      .select({
        id: stores.id,
        companyId: stores.companyId,
        name: stores.name,
        currency: stores.defaultCurrency,
      })
      .from(stores)
      .where(and(eq(stores.isActive, true), isNull(stores.deletedAt)))
      .execute();
  }

  // ── Generate every nudge type for one store, insert (skip existing period) ─

  async generateForStore(store: {
    id: string;
    companyId: string;
    name: string;
    currency: string | null;
  }): Promise<number> {
    const periodKey = currentPeriodKey();

    const entitled = await Promise.all(
      (Object.keys(NUDGE_REQUIREMENTS) as NudgeType[]).map(async (type) => {
        const req = NUDGE_REQUIREMENTS[type];
        const hasPlan = await this.companyHasFeature(
          store.companyId,
          req.planFeature,
        );
        // Plugin check only runs once the plan already qualifies — no
        // point reading company_settings for a company that fails the
        // cheaper, already-cached plan check anyway.
        const hasPlugin = req.pluginKey
          ? hasPlan &&
            (await this.companySettings.isPluginEnabled(
              store.companyId,
              req.pluginKey,
            ))
          : hasPlan;
        return [type, hasPlugin] as const;
      }),
    );
    const entitledTypes = new Set(
      entitled.filter(([, ok]) => ok).map(([type]) => type),
    );

    const detectors: Array<[NudgeType, () => Promise<NudgeCandidate | null>]> =
      [
        [
          'abandoned_cart_value',
          () =>
            this.detectAbandonedCartValue(
              store,
              periodKey,
            ) as Promise<NudgeCandidate | null>,
        ],
        [
          'low_stock_top_seller',
          () =>
            this.detectLowStockTopSeller(
              store,
              periodKey,
            ) as Promise<NudgeCandidate | null>,
        ],
        [
          'dispatch_backlog',
          () =>
            this.detectDispatchBacklog(
              store,
              periodKey,
            ) as Promise<NudgeCandidate | null>,
        ],
        [
          'invoice_overdue',
          () =>
            this.detectInvoiceOverdue(
              store,
              periodKey,
            ) as Promise<NudgeCandidate | null>,
        ],
      ];

    const candidates = await Promise.all(
      detectors.map(([type, run]) =>
        entitledTypes.has(type) ? run() : Promise.resolve(null),
      ),
    );

    const detected = candidates.filter(
      (c): c is NonNullable<typeof c> => c !== null,
    );
    if (!detected.length) return 0;

    const expiresAt = new Date(
      Date.now() + NUDGE_TTL_DAYS * 24 * 60 * 60 * 1000,
    );
    const rows: NudgeCandidate[] = detected.map((c) => ({ ...c, expiresAt }));

    // Superseding: a fresh nudge for (store, type) replaces whatever prior
    // undismissed one was showing, so the merchant never sees a stale
    // figure sitting alongside — or instead of — this period's insert.
    await Promise.all(
      rows.map((row) =>
        this.db
          .update(nudges)
          .set({ dismissedAt: new Date() })
          .where(
            and(
              eq(nudges.companyId, row.companyId),
              eq(nudges.storeId, row.storeId),
              eq(nudges.type, row.type),
              sql`${nudges.periodKey} <> ${row.periodKey}`,
              isNull(nudges.dismissedAt),
            ),
          )
          .execute(),
      ),
    );

    const inserted = await this.db
      .insert(nudges)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: nudges.id })
      .execute();

    return inserted.length;
  }

  // ── 1. Abandoned cart value ───────────────────────────────────────────────

  private async detectAbandonedCartValue(
    store: { id: string; companyId: string; currency: string | null },
    periodKey: string,
  ) {
    const since = new Date(
      Date.now() - ABANDONED_CART_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );

    const [row] = await this.db
      .select({
        cartCount: sql<number>`count(*)::int`,
        totalValue: sql<number>`coalesce(sum(${carts.total}), 0)`,
      })
      .from(carts)
      .where(
        and(
          eq(carts.companyId, store.companyId),
          eq(carts.storeId, store.id),
          eq(carts.status, 'abandoned'),
          gte(carts.abandonedAt, since),
          sql`(SELECT COUNT(*) FROM cart_items ci WHERE ci.cart_id = ${carts.id}) > 0`,
        ),
      )
      .execute();

    const cartCount = Number(row?.cartCount ?? 0);
    const totalValue = Number(row?.totalValue ?? 0);
    if (cartCount === 0 || totalValue <= 0) return null;

    const currency = store.currency ?? 'NGN';
    const formatted = formatMoney(totalValue, currency);

    return {
      companyId: store.companyId,
      storeId: store.id,
      type: 'abandoned_cart_value' as const,
      severity: 'warning' as const,
      title: `${formatted} sitting in abandoned carts`,
      body: `${cartCount} cart${cartCount === 1 ? '' : 's'} abandoned in the last ${ABANDONED_CART_WINDOW_DAYS} days, worth ${formatted}. Consider a recovery email or a follow-up discount.`,
      data: {
        cartCount,
        totalValue,
        currency,
        windowDays: ABANDONED_CART_WINDOW_DAYS,
      },
      periodKey,
    };
  }

  // ── 2. Low stock on a top-selling product ────────────────────────────────

  private async detectLowStockTopSeller(
    store: { id: string; companyId: string; currency: string | null },
    periodKey: string,
  ) {
    const [lowStockItems, topSellers] = await Promise.all([
      this.inventoryStock.getLowStockItems(store.companyId, store.id),
      this.extendedAnalytics.abcClassification({
        companyId: store.companyId,
        storeId: store.id,
        from: new Date(
          Date.now() - TOP_SELLER_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
        ),
        to: new Date(),
        limit: TOP_SELLER_LIMIT,
      }),
    ]);

    if (!lowStockItems.length || !topSellers.length) return null;

    const topVariantIds = new Set(
      topSellers.map((t) => t.variantId).filter(Boolean),
    );

    const hits = lowStockItems.filter((item) =>
      topVariantIds.has(item.variantId),
    );
    if (!hits.length) return null;

    const top = hits[0];
    const topSellerInfo = topSellers.find((t) => t.variantId === top.variantId);
    const revenueMinor = Number(topSellerInfo?.revenueMinor ?? 0);
    const productLabel = top.variantTitle
      ? `${top.productName} (${top.variantTitle})`
      : top.productName;

    const extra =
      hits.length > 1
        ? ` and ${hits.length - 1} other top seller${hits.length - 1 === 1 ? '' : 's'}`
        : '';

    return {
      companyId: store.companyId,
      storeId: store.id,
      type: 'low_stock_top_seller' as const,
      severity: 'critical' as const,
      title: `Low stock on a top seller: ${productLabel}`,
      body: `${productLabel} is running low on stock${extra} — this product alone drove ${formatMoney(revenueMinor / 100, store.currency ?? 'NGN')} in sales over the last ${TOP_SELLER_LOOKBACK_DAYS} days. Restock soon to avoid lost sales.`,
      data: {
        products: hits.map((h) => ({
          productId: h.productId,
          variantId: h.variantId,
          productName: h.productName,
          variantTitle: h.variantTitle,
          inStock: h.inStock,
        })),
        lookbackDays: TOP_SELLER_LOOKBACK_DAYS,
      },
      periodKey,
    };
  }

  // ── 3. Dispatch backlog ───────────────────────────────────────────────────

  private async detectDispatchBacklog(
    store: { id: string; companyId: string },
    periodKey: string,
  ) {
    const cutoff = new Date(
      Date.now() - DISPATCH_STUCK_DAYS * 24 * 60 * 60 * 1000,
    );

    const stuck = await this.db
      .select({
        orderId: orderDispatches.orderId,
        createdAt: orderDispatches.createdAt,
      })
      .from(orderDispatches)
      .where(
        and(
          eq(orderDispatches.companyId, store.companyId),
          eq(orderDispatches.storeId, store.id),
          eq(orderDispatches.status, 'pending'),
          lt(orderDispatches.createdAt, cutoff),
        ),
      )
      .execute();

    if (!stuck.length) return null;

    return {
      companyId: store.companyId,
      storeId: store.id,
      type: 'dispatch_backlog' as const,
      severity: 'warning' as const,
      title: `${stuck.length} order${stuck.length === 1 ? '' : 's'} stuck awaiting dispatch`,
      body: `${stuck.length} order${stuck.length === 1 ? '' : 's'} have been awaiting dispatch for more than ${DISPATCH_STUCK_DAYS} days. Customers are waiting — dispatch these to avoid complaints or cancellations.`,
      data: {
        orderIds: stuck.map((s) => s.orderId),
        stuckDaysThreshold: DISPATCH_STUCK_DAYS,
      },
      periodKey,
    };
  }

  // ── 4. Invoice overdue ─────────────────────────────────────────────────────

  private async detectInvoiceOverdue(
    store: { id: string; companyId: string; currency: string | null },
    periodKey: string,
  ) {
    const now = new Date();

    const overdue = await this.db
      .select({
        invoiceId: invoices.id,
        balanceMinor: invoices.balanceMinor,
        dueAt: invoices.dueAt,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, store.companyId),
          eq(invoices.storeId, store.id),
          sql`${invoices.status} IN ('issued', 'partially_paid')`,
          lt(invoices.dueAt, now),
        ),
      )
      .execute();

    if (!overdue.length) return null;

    const totalOverdueMinor = overdue.reduce(
      (sum, i) => sum + Number(i.balanceMinor ?? 0),
      0,
    );
    const formatted = formatMoney(
      totalOverdueMinor / 100,
      store.currency ?? 'NGN',
    );

    return {
      companyId: store.companyId,
      storeId: store.id,
      type: 'invoice_overdue' as const,
      severity: 'critical' as const,
      title: `${overdue.length} overdue invoice${overdue.length === 1 ? '' : 's'} worth ${formatted}`,
      body: `${overdue.length} invoice${overdue.length === 1 ? '' : 's'} past their due date, totalling ${formatted} outstanding. Consider sending a payment reminder.`,
      data: {
        invoiceIds: overdue.map((i) => i.invoiceId),
        totalOverdueMinor,
      },
      periodKey,
    };
  }

  // ── Admin: list / dismiss ──────────────────────────────────────────────────

  /**
   * userPermissions gates by what the *viewer* can act on — a nudge
   * generated for the company is still worthless (and confusing) to a
   * staff member who lacks permission to reach the screen it links to.
   * Plan entitlement is enforced earlier, at generation time.
   */
  async listActive(
    companyId: string,
    storeId: string | undefined,
    userPermissions: string[],
  ) {
    const rows = await this.db
      .select()
      .from(nudges)
      .where(
        and(
          eq(nudges.companyId, companyId),
          storeId ? eq(nudges.storeId, storeId) : undefined,
          isNull(nudges.dismissedAt),
          sql`(${nudges.expiresAt} IS NULL OR ${nudges.expiresAt} > now())`,
        ),
      )
      .orderBy(sql`${nudges.createdAt} DESC`)
      .execute();

    return rows.filter((row) => {
      const req = NUDGE_REQUIREMENTS[row.type as NudgeType];
      return !req || userPermissions.includes(req.permission);
    });
  }

  async dismiss(companyId: string, nudgeId: string, userPermissions: string[]) {
    const [row] = await this.db
      .select({ type: nudges.type })
      .from(nudges)
      .where(and(eq(nudges.companyId, companyId), eq(nudges.id, nudgeId)))
      .execute();

    // Same "not found" for missing vs. unauthorized — don't reveal that a
    // nudge type the caller can't see even exists.
    if (!row) {
      throw new NotFoundException('Nudge not found');
    }

    const req = NUDGE_REQUIREMENTS[row.type as NudgeType];
    if (req && !userPermissions.includes(req.permission)) {
      throw new NotFoundException('Nudge not found');
    }

    await this.db
      .update(nudges)
      .set({ dismissedAt: new Date() })
      .where(and(eq(nudges.companyId, companyId), eq(nudges.id, nudgeId)))
      .execute();
    return { dismissed: true };
  }
}
