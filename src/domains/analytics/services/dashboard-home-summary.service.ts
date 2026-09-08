import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  orders,
  orderDispatches,
  quoteRequests,
  storefrontEvents,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { DashboardRangeArgs } from '../inputs/analytics.input';

type PeriodOrderStats = {
  grossSalesMinor: number;
  fulfilledOrders: number;
  onHoldOrders: number;
  totalOrders: number;
};

/**
 * Fully self-contained — does its own minimal queries rather than calling
 * into DashboardCommerceAnalyticsService/DashboardAnalyticsService/
 * OrderDispatchService/QuoteService. Those services compute more than the
 * homepage needs (e.g. gross-sales cards + VAT + bounce rate + full
 * dispatch rows with joins) and each already runs current-AND-previous
 * period queries internally, so calling through them for a "just show me
 * 8 numbers" homepage summary was doing several times the necessary work.
 */
@Injectable()
export class DashboardHomeSummaryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly cache: CacheService,
  ) {}

  private keySuffix(args: DashboardRangeArgs & { storeId: string }) {
    return `store:${args.storeId}:from:${args.from.toISOString()}:to:${args.to.toISOString()}`;
  }

  private previousRange(from: Date, to: Date) {
    const ms = to.getTime() - from.getTime();
    const prevTo = new Date(from.getTime());
    const prevFrom = new Date(from.getTime() - ms);
    return { prevFrom, prevTo };
  }

  private changePct(current: number, previous: number): number | null {
    if (previous === 0) return null;
    return (current - previous) / previous;
  }

  private async getStoreCurrency(
    companyId: string,
    storeId: string,
  ): Promise<string> {
    const [store] = await this.db
      .select({ currency: stores.defaultCurrency })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();

    return store?.currency ?? 'NGN';
  }

  private async orderStats(
    companyId: string,
    storeId: string,
    from: Date,
    to: Date,
  ): Promise<PeriodOrderStats> {
    // Bucket by fulfilledAt, falling back to createdAt for orders that
    // predate the column — the same expression the commerce analytics
    // service uses, so the overview card and the analytics page put the
    // same order in the same period. They disagreed before this: one
    // dated a sale when the order was started, the other when it
    // shipped, and an order built up over days lands in different weeks
    // under those two rules.
    //
    // Not paidAt: a lay-buy or manual order can go months between being
    // fulfilled and having its payment recorded, and a late payment then
    // moves an old order's whole total into whatever month it landed in.
    const orderTs = sql`coalesce(${orders.fulfilledAt}, ${orders.createdAt})`;
    const baseWhere = and(
      eq(orders.companyId, companyId),
      eq(orders.storeId, storeId),
      gte(orderTs, from),
      lt(orderTs, to),
    );

    const [row] = await this.db
      .select({
        // Per-row kobo/naira normalization — see checkout.service.ts's
        // toMinor() writes; not every order has subtotalMinor populated,
        // so a stray un-backfilled row's naira value must be converted
        // per row rather than falling back at the sum() level.
        grossSalesMinor: sql<number>`
          sum(
            case when ${orders.status} = 'fulfilled' then
              coalesce(
                nullif(${orders.subtotalMinor}, 0),
                cast(${orders.subtotal} as numeric) * 100
              )
            else 0 end
          )
        `,
        fulfilledOrders: sql<number>`
          sum(case when ${orders.status} = 'fulfilled' then 1 else 0 end)::int
        `,
        onHoldOrders: sql<number>`
          sum(case when ${orders.status} = 'pending_payment' then 1 else 0 end)::int
        `,
        totalOrders: sql<number>`count(*)::int`,
      })
      .from(orders)
      .where(baseWhere)
      .execute();

    // TEMPORARY: debugging the gross-sales mismatch between this card and
    // the analytics page. Remove with DEBUG_NO_CACHE.
    console.log('[home-summary] orderStats', {
      storeId,
      from: from.toISOString(),
      to: to.toISOString(),
      bucketedBy: 'coalesce(fulfilledAt, createdAt)',
      grossSalesMinor: Number(row?.grossSalesMinor ?? 0),
      grossSalesMajor: Number(row?.grossSalesMinor ?? 0) / 100,
      fulfilledOrders: Number(row?.fulfilledOrders ?? 0),
      totalOrders: Number(row?.totalOrders ?? 0),
    });

    return {
      grossSalesMinor: Number(row?.grossSalesMinor ?? 0),
      fulfilledOrders: Number(row?.fulfilledOrders ?? 0),
      onHoldOrders: Number(row?.onHoldOrders ?? 0),
      totalOrders: Number(row?.totalOrders ?? 0),
    };
  }

  private async websiteStats(
    companyId: string,
    storeId: string,
    from: Date,
    to: Date,
  ) {
    const baseWhere = and(
      eq(storefrontEvents.companyId, companyId),
      eq(storefrontEvents.storeId, storeId),
      eq(storefrontEvents.event, 'page_view'),
      gte(storefrontEvents.ts, from),
      lt(storefrontEvents.ts, to),
    );

    const [row] = await this.db
      .select({
        pageViews: sql<number>`count(*)::int`,
        visits: sql<number>`count(distinct ${storefrontEvents.sessionId})::int`,
      })
      .from(storefrontEvents)
      .where(baseWhere)
      .execute();

    return {
      pageViews: Number(row?.pageViews ?? 0),
      visits: Number(row?.visits ?? 0),
    };
  }

  async homeSummary(args: DashboardRangeArgs & { storeId: string }) {
    const { companyId, storeId, from, to } = args;

    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'home-summary',
      this.keySuffix(args),
    ];

    // TEMPORARY (debugging gross-sales mismatch): bypasses the cache so
    // each request recomputes. Remove along with the console.logs below.
    const DEBUG_NO_CACHE = true;

    const run = async () => {
      const { prevFrom, prevTo } = this.previousRange(from, to);

      const [
        currency,
        current,
        previous,
        website,
        prevWebsite,
        dispatchCount,
        newQuoteCount,
      ] = await Promise.all([
        this.getStoreCurrency(companyId, storeId),
        this.orderStats(companyId, storeId, from, to),
        this.orderStats(companyId, storeId, prevFrom, prevTo),
        this.websiteStats(companyId, storeId, from, to),
        this.websiteStats(companyId, storeId, prevFrom, prevTo),

        this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(orderDispatches)
          .where(
            and(
              eq(orderDispatches.companyId, companyId),
              eq(orderDispatches.storeId, storeId),
              eq(orderDispatches.status, 'pending'),
            ),
          )
          .execute()
          .then((rows) => Number(rows[0]?.count ?? 0)),

        this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(quoteRequests)
          .where(
            and(
              eq(quoteRequests.companyId, companyId),
              eq(quoteRequests.storeId, storeId),
              eq(quoteRequests.status, 'new'),
              sql`${quoteRequests.deletedAt} is null`,
            ),
          )
          .execute()
          .then((rows) => Number(rows[0]?.count ?? 0)),
      ]);

      const aovMinor =
        current.fulfilledOrders > 0
          ? Math.round(current.grossSalesMinor / current.fulfilledOrders)
          : 0;
      const prevAovMinor =
        previous.fulfilledOrders > 0
          ? Math.round(previous.grossSalesMinor / previous.fulfilledOrders)
          : 0;

      return {
        currency,

        grossSalesMinor: current.grossSalesMinor,
        grossSalesDeltaPct: this.changePct(
          current.grossSalesMinor,
          previous.grossSalesMinor,
        ),
        fulfilledOrders: current.fulfilledOrders,
        fulfilledOrdersDeltaPct: this.changePct(
          current.fulfilledOrders,
          previous.fulfilledOrders,
        ),

        pageViews: website.pageViews,
        pageViewsDeltaPct: this.changePct(
          website.pageViews,
          prevWebsite.pageViews,
        ),
        visits: website.visits,
        visitsDeltaPct: this.changePct(website.visits, prevWebsite.visits),

        aovMinor,
        aovDeltaPct: this.changePct(aovMinor, prevAovMinor),

        recentOrdersCount: current.totalOrders,
        ordersOnHoldCount: current.onHoldOrders,
        dispatchRequestsCount: dispatchCount,
        newQuotesCount: newQuoteCount,
      };
    };

    return DEBUG_NO_CACHE
      ? run()
      : this.cache.getOrSetVersioned(companyId, cacheKeyParts, run);
  }
}
