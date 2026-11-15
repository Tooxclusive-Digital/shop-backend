// src/modules/analytics/services/dashboard-analytics.service.ts
import { Injectable, Inject } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  storefrontEvents,
  storefrontSessions,
} from 'src/infrastructure/drizzle/schema';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  DashboardRangeArgs,
  Delta,
  OverviewResult,
  OverviewWithDelta,
} from '../inputs/analytics.input';

@Injectable()
export class DashboardAnalyticsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly cache: CacheService,
  ) {}

  private eventWhere(args: DashboardRangeArgs) {
    const { companyId, storeId, from, to } = args;

    const clauses = [
      eq(storefrontEvents.companyId, companyId),
      eq(storefrontEvents.event, 'page_view'),
      gte(storefrontEvents.ts, from),
      lt(storefrontEvents.ts, to),
    ];

    if (storeId) clauses.push(eq(storefrontEvents.storeId, storeId));
    return and(...clauses);
  }

  private sessionWhere(args: DashboardRangeArgs) {
    const { companyId, storeId, from, to } = args;

    const clauses = [
      eq(storefrontSessions.companyId, companyId),
      gte(storefrontSessions.lastSeenAt, from),
      lt(storefrontSessions.lastSeenAt, to),
    ];

    if (storeId) clauses.push(eq(storefrontSessions.storeId, storeId));
    return and(...clauses);
  }

  private keySuffix(args: DashboardRangeArgs) {
    const storePart = args.storeId ? `store:${args.storeId}` : 'store:all';
    return `${storePart}:from:${args.from.toISOString()}:to:${args.to.toISOString()}`;
  }

  private makeDelta(current: number, previous: number): Delta {
    const change = current - previous;
    const changePct = previous === 0 ? null : change / previous;
    return { current, previous, change, changePct };
  }

  private previousRange(args: DashboardRangeArgs) {
    const ms = args.to.getTime() - args.from.getTime();
    const prevTo = new Date(args.from.getTime());
    const prevFrom = new Date(args.from.getTime() - ms);
    return { prevFrom, prevTo };
  }

  // -----------------------------
  // Core computations (uncached)
  // -----------------------------
  private async computeOverview(
    args: DashboardRangeArgs,
  ): Promise<OverviewResult> {
    // Bounce rate via session->count aggregation
    const { companyId, storeId, from, to } = args;

    const subquery = this.db
      .select({
        sessionId: storefrontEvents.sessionId,
        pvCount: sql<number>`count(*)`.as('pv_count'),
      })
      .from(storefrontEvents)
      .where(
        and(
          eq(storefrontEvents.companyId, companyId),
          eq(storefrontEvents.event, 'page_view'),
          gte(storefrontEvents.ts, from),
          lt(storefrontEvents.ts, to),
          storeId ? eq(storefrontEvents.storeId, storeId) : sql`true`,
        ),
      )
      .groupBy(storefrontEvents.sessionId)
      .as('s');

    // Page views, unique visits, and bounce aggregation are independent
    // reads over the same event range — run all three in parallel.
    const [[pv], [visits], [bounceRow]] = await Promise.all([
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(storefrontEvents)
        .where(this.eventWhere(args))
        .execute(),
      this.db
        .select({
          count: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
        })
        .from(storefrontEvents)
        .where(this.eventWhere(args))
        .execute(),
      this.db
        .select({
          bounces: sql<number>`sum(case when ${subquery.pvCount} = 1 then 1 else 0 end)`,
          sessions: sql<number>`count(*)`,
        })
        .from(subquery)
        .execute(),
    ]);

    const pageViews = Number(pv?.count ?? 0);
    const visitCount = Number(visits?.count ?? 0);

    const sessions = Number(bounceRow?.sessions ?? 0);
    const bounces = Number(bounceRow?.bounces ?? 0);

    return {
      pageViews,
      visits: visitCount,
      pagesPerVisit: visitCount > 0 ? pageViews / visitCount : 0,
      bounceRate: sessions > 0 ? bounces / sessions : 0,

      // Future commerce KPIs
      orders: null,
      revenue: null,
      conversionRate: null,
      aov: null,
    };
  }

  // -----------------------------
  // Public APIs (cached)
  // -----------------------------

  /**
   * Overview + deltas vs previous equal-length range.
   * Cached (versioned) per company, storeId, and range.
   */
  async overview(args: DashboardRangeArgs): Promise<OverviewWithDelta> {
    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'overview',
      this.keySuffix(args),
    ];

    return this.cache.getOrSetVersioned(
      args.companyId,
      cacheKeyParts,
      async () => {
        const { prevFrom, prevTo } = this.previousRange(args);
        const prevArgs: DashboardRangeArgs = {
          companyId: args.companyId,
          storeId: args.storeId ?? null,
          from: prevFrom,
          to: prevTo,
        };

        // Current and previous period aggregates are independent — parallel.
        const [current, previous] = await Promise.all([
          this.computeOverview(args),
          this.computeOverview(prevArgs),
        ]);

        return {
          ...current,
          deltas: {
            pageViews: this.makeDelta(current.pageViews, previous.pageViews),
            visits: this.makeDelta(current.visits, previous.visits),
            pagesPerVisit: this.makeDelta(
              current.pagesPerVisit,
              previous.pagesPerVisit,
            ),
            bounceRate: this.makeDelta(current.bounceRate, previous.bounceRate),
          },
          previousRange: {
            from: prevFrom.toISOString(),
            to: prevTo.toISOString(),
          },
        };
      },
    );
  }

  /**
   * Top pages (cached)
   */
  async topPages(args: DashboardRangeArgs & { limit?: number }) {
    const limit = args.limit ?? 20;
    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'top-pages',
      `limit:${limit}`,
      this.keySuffix(args),
    ];

    return this.cache.getOrSetVersioned(
      args.companyId,
      cacheKeyParts,
      async () => {
        const rows = await this.db
          .select({
            path: storefrontEvents.path,
            title: storefrontEvents.title,
            pageViews: sql<number>`count(*)`,
            visits: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
          })
          .from(storefrontEvents)
          .where(this.eventWhere(args))
          .groupBy(storefrontEvents.path, storefrontEvents.title)
          .orderBy(desc(sql`count(*)`))
          .limit(limit)
          .execute();

        return rows.map((r) => ({
          path: r.path ?? '',
          title: r.title ?? '',
          pageViews: Number(r.pageViews ?? 0),
          visits: Number(r.visits ?? 0),
        }));
      },
    );
  }

  /**
   * Landing pages (cached)
   */
  async landingPages(args: DashboardRangeArgs & { limit?: number }) {
    const limit = args.limit ?? 20;
    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'landing-pages',
      `limit:${limit}`,
      this.keySuffix(args),
    ];

    return this.cache.getOrSetVersioned(
      args.companyId,
      cacheKeyParts,
      async () => {
        const { companyId, storeId, from, to } = args;

        const firstPageSubquery = this.db
          .selectDistinctOn([storefrontEvents.sessionId], {
            sessionId: storefrontEvents.sessionId,
            path: storefrontEvents.path,
            title: storefrontEvents.title,
            ts: storefrontEvents.ts,
          })
          .from(storefrontEvents)
          .where(
            and(
              eq(storefrontEvents.companyId, companyId),
              eq(storefrontEvents.event, 'page_view'),
              gte(storefrontEvents.ts, from),
              lt(storefrontEvents.ts, to),
              storeId ? eq(storefrontEvents.storeId, storeId) : sql`true`,
            ),
          )
          .orderBy(storefrontEvents.sessionId, storefrontEvents.ts)
          .as('first');

        const rows = await this.db
          .select({
            path: firstPageSubquery.path,
            title: firstPageSubquery.title,
            visits: sql<number>`count(*)`,
          })
          .from(firstPageSubquery)
          .groupBy(firstPageSubquery.path, firstPageSubquery.title)
          .orderBy(desc(sql`count(*)`))
          .limit(limit)
          .execute();

        return rows.map((r) => ({
          path: (r.path ?? '') as string,
          title: (r.title ?? '') as string,
          visits: Number(r.visits ?? 0),
        }));
      },
    );
  }

  /**
   * Timeseries (cached)
   */
  async timeseries(args: DashboardRangeArgs & { bucket?: 'hour' | 'day' }) {
    // whitelisted then inlined — binding it as a parameter makes Postgres
    // treat the SELECT and GROUP BY date_trunc calls as different expressions
    const bucket = args.bucket === 'hour' ? 'hour' : 'day';
    const trunc = sql.raw(`date_trunc('${bucket}', "storefront_events"."ts")`);
    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'timeseries',
      `bucket:${bucket}`,
      this.keySuffix(args),
    ];

    return this.cache.getOrSetVersioned(
      args.companyId,
      cacheKeyParts,
      async () => {
        const rows = await this.db
          .select({
            t: sql<string>`${trunc}`,
            pageViews: sql<number>`count(*)`,
            visits: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
          })
          .from(storefrontEvents)
          .where(this.eventWhere(args))
          .groupBy(trunc)
          .orderBy(trunc)
          .execute();

        return rows.map((r) => ({
          t: r.t,
          pageViews: Number(r.pageViews ?? 0),
          visits: Number(r.visits ?? 0),
        }));
      },
    );
  }

  /**
   * Last event timestamp (cached)
   */
  async lastEventAt(args: DashboardRangeArgs) {
    const cacheKeyParts = [
      'analytics',
      'dashboard',
      'last-event-at',
      this.keySuffix(args),
    ];

    return this.cache.getOrSetVersioned(
      args.companyId,
      cacheKeyParts,
      async () => {
        const rows = await this.db
          .select({ ts: storefrontEvents.ts })
          .from(storefrontEvents)
          .where(
            and(
              eq(storefrontEvents.companyId, args.companyId),
              args.storeId
                ? eq(storefrontEvents.storeId, args.storeId)
                : sql`true`,
            ),
          )
          .orderBy(desc(storefrontEvents.ts))
          .limit(1)
          .execute();

        return rows[0]?.ts ?? null;
      },
    );
  }

  // ─────────────────────────────────────────────
  // Traffic sources — classify session referrers
  // ─────────────────────────────────────────────
  private classifySource(referrer: string | null): string {
    if (!referrer || !referrer.trim()) return 'Direct';
    let host: string;
    try {
      host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return 'Other';
    }
    if (
      /(^|\.)google\./.test(host) ||
      host.includes('bing.') ||
      host.includes('duckduckgo.') ||
      host.includes('yahoo.')
    )
      return 'Search';
    if (host.includes('instagram.')) return 'Instagram';
    if (
      host.includes('facebook.') ||
      host === 'fb.com' ||
      host === 'l.facebook.com'
    )
      return 'Facebook';
    if (host.includes('whatsapp.') || host === 'wa.me') return 'WhatsApp';
    if (host.includes('tiktok.')) return 'TikTok';
    if (host.includes('twitter.') || host === 'x.com' || host === 't.co')
      return 'X (Twitter)';
    if (host.includes('youtube.') || host === 'youtu.be') return 'YouTube';
    if (host.includes('linkedin.')) return 'LinkedIn';
    return host;
  }

  private async sourceCounts(args: DashboardRangeArgs) {
    const rows = await this.db
      .select({
        referrer: storefrontSessions.referrer,
        visits: sql<number>`count(*)`,
      })
      .from(storefrontSessions)
      .where(this.sessionWhere(args))
      .groupBy(storefrontSessions.referrer)
      .execute();

    const bySource = new Map<string, number>();
    let total = 0;
    for (const r of rows) {
      const source = this.classifySource(r.referrer);
      const visits = Number(r.visits ?? 0);
      bySource.set(source, (bySource.get(source) ?? 0) + visits);
      total += visits;
    }
    return { bySource, total };
  }

  async trafficSources(args: DashboardRangeArgs & { limit?: number }) {
    const limit = args.limit ?? 10;

    return this.cache.getOrSetVersioned(
      args.companyId,
      ['analytics', 'dashboard', 'traffic-sources', this.keySuffix(args)],
      async () => {
        // previous period of equal length, ending where this one starts
        const spanMs = args.to.getTime() - args.from.getTime();
        const prevArgs: DashboardRangeArgs = {
          ...args,
          from: new Date(args.from.getTime() - spanMs),
          to: args.from,
        };

        const [current, previous] = await Promise.all([
          this.sourceCounts(args),
          this.sourceCounts(prevArgs),
        ]);

        const sources = Array.from(current.bySource.entries())
          .map(([source, visits]) => {
            const prev = previous.bySource.get(source) ?? 0;
            return {
              source,
              visits,
              share: current.total > 0 ? visits / current.total : 0,
              previousVisits: prev,
              changePct: prev > 0 ? (visits - prev) / prev : null,
            };
          })
          .sort((a, b) => b.visits - a.visits)
          .slice(0, limit);

        return { total: current.total, previousTotal: previous.total, sources };
      },
    );
  }

  // ─────────────────────────────────────────────
  // Conversion funnel — sessions through purchase
  // ─────────────────────────────────────────────
  async conversionFunnel(args: DashboardRangeArgs) {
    return this.cache.getOrSetVersioned(
      args.companyId,
      ['analytics', 'dashboard', 'funnel', this.keySuffix(args)],
      async () => {
        const distinctSessionsFor = async (event: string) => {
          const clauses = [
            eq(storefrontEvents.companyId, args.companyId),
            eq(storefrontEvents.event, event),
            gte(storefrontEvents.ts, args.from),
            lt(storefrontEvents.ts, args.to),
          ];
          if (args.storeId)
            clauses.push(eq(storefrontEvents.storeId, args.storeId));

          const [row] = await this.db
            .select({
              n: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
            })
            .from(storefrontEvents)
            .where(and(...clauses))
            .execute();
          return Number(row?.n ?? 0);
        };

        const [[visitsRow], addToCart, beginCheckout, purchase] =
          await Promise.all([
            this.db
              .select({ n: sql<number>`count(*)` })
              .from(storefrontSessions)
              .where(this.sessionWhere(args))
              .execute(),
            distinctSessionsFor('add_to_cart'),
            distinctSessionsFor('begin_checkout'),
            distinctSessionsFor('purchase'),
          ]);

        const visits = Number(visitsRow?.n ?? 0);
        const rate = (n: number, of: number) => (of > 0 ? n / of : 0);

        return {
          steps: [
            { step: 'visits', sessions: visits, rateFromPrevious: 1 },
            {
              step: 'add_to_cart',
              sessions: addToCart,
              rateFromPrevious: rate(addToCart, visits),
            },
            {
              step: 'begin_checkout',
              sessions: beginCheckout,
              rateFromPrevious: rate(beginCheckout, addToCart),
            },
            {
              step: 'purchase',
              sessions: purchase,
              rateFromPrevious: rate(purchase, beginCheckout),
            },
          ],
          overallConversion: rate(purchase, visits),
        };
      },
    );
  }

  /**
   * Visits that went on to WhatsApp: a click on a link to the store's
   * WhatsApp number, or its chat button (whatsapp_click, sent by the
   * storefront). A click opens WhatsApp; it doesn't prove a message was
   * sent. Each visit counts once however many times it clicked, and the
   * pages show where those clicks happened.
   */
  async whatsappClicks(args: DashboardRangeArgs & { limit?: number }) {
    const limit = args.limit ?? 5;
    return this.cache.getOrSetVersioned(
      args.companyId,
      [
        'analytics',
        'dashboard',
        'whatsapp',
        `limit:${limit}`,
        this.keySuffix(args),
      ],
      async () => {
        const clauses = [
          eq(storefrontEvents.companyId, args.companyId),
          eq(storefrontEvents.event, 'whatsapp_click'),
          gte(storefrontEvents.ts, args.from),
          lt(storefrontEvents.ts, args.to),
        ];
        if (args.storeId)
          clauses.push(eq(storefrontEvents.storeId, args.storeId));
        const where = and(...clauses);

        const [[totals], [visitsRow], pages] = await Promise.all([
          this.db
            .select({
              clicks: sql<number>`count(*)`,
              sessions: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
            })
            .from(storefrontEvents)
            .where(where)
            .execute(),
          this.db
            .select({ n: sql<number>`count(*)` })
            .from(storefrontSessions)
            .where(this.sessionWhere(args))
            .execute(),
          this.db
            .select({
              path: storefrontEvents.path,
              title: sql<string | null>`max(${storefrontEvents.title})`,
              clicks: sql<number>`count(*)`,
              sessions: sql<number>`count(distinct ${storefrontEvents.sessionId})`,
            })
            .from(storefrontEvents)
            .where(where)
            .groupBy(storefrontEvents.path)
            .orderBy(
              desc(sql`count(distinct ${storefrontEvents.sessionId})`),
              desc(sql`count(*)`),
            )
            .limit(limit)
            .execute(),
        ]);

        const sessions = Number(totals?.sessions ?? 0);
        const visits = Number(visitsRow?.n ?? 0);
        return {
          sessions,
          clicks: Number(totals?.clicks ?? 0),
          visits,
          rate: visits > 0 ? sessions / visits : 0,
          pages: pages.map((r) => ({
            path: r.path ?? '',
            title: r.title ?? '',
            clicks: Number(r.clicks ?? 0),
            sessions: Number(r.sessions ?? 0),
          })),
        };
      },
    );
  }

  /**
   * Live view: who is on the website right now.
   *
   * "Right now" is a session seen in the last LIVE_WINDOW_MINUTES. A
   * session's lastSeenAt moves on every tracked event (each page view), so
   * someone reading one page for longer than the window drops off: the
   * same rule Shopify's Live View uses.
   *
   * Each live visitor is at one stage, from their own recent events:
   * - purchased: bought in the last 30 minutes;
   * - checkingOut: started checkout in the last 30 minutes, and hasn't
   *   bought since;
   * - cart: added to cart today (24h) and hasn't bought since;
   * - browsing: everyone else.
   *
   * Not cached: it's polled every few seconds and must move.
   */
  async live(args: { companyId: string; storeId?: string | null }) {
    const now = new Date();
    const since = new Date(now.getTime() - LIVE_WINDOW_MINUTES * 60_000);
    const storeSessions = args.storeId
      ? sql`and s.store_id = ${args.storeId}`
      : sql``;
    const storeEvents = args.storeId
      ? sql`and e.store_id = ${args.storeId}`
      : sql``;

    const thirtyMinAgo = new Date(now.getTime() - 30 * 60_000);
    const dayAgo = new Date(now.getTime() - 24 * 3600_000);

    // One stage per live visitor, from their furthest step that still
    // stands (a purchase ends the cart and checkout before it).
    const stagesQuery = sql`
      with live as (
        select s.session_id
        from storefront_sessions s
        where s.company_id = ${args.companyId}
          and s.last_seen_at >= ${since}
          ${storeSessions}
      ),
      marks as (
        select l.session_id,
          max(e.ts) filter (where e.event = 'purchase') as bought_at,
          max(e.ts) filter (where e.event = 'begin_checkout') as checkout_at,
          max(e.ts) filter (where e.event = 'add_to_cart') as cart_at
        from live l
        left join storefront_events e
          on e.company_id = ${args.companyId}
         and e.session_id = l.session_id
         and e.ts >= ${dayAgo}
         and e.event in ('purchase', 'begin_checkout', 'add_to_cart')
        group by l.session_id
      )
      select
        case
          when bought_at >= ${thirtyMinAgo} then 'purchased'
          when checkout_at >= ${thirtyMinAgo}
            and (bought_at is null or bought_at < checkout_at) then 'checkingOut'
          when cart_at is not null
            and (bought_at is null or bought_at < cart_at) then 'cart'
          else 'browsing'
        end as stage,
        count(*)::int as n
      from marks
      group by 1
    `;

    // Where live visitors are, with each page's latest title.
    const pagesQuery = sql`
      with top as (
        select s.last_path as path, count(*)::int as visitors
        from storefront_sessions s
        where s.company_id = ${args.companyId}
          and s.last_seen_at >= ${since}
          and s.last_path is not null
          ${storeSessions}
        group by s.last_path
        order by visitors desc, s.last_path
        limit 5
      )
      select t.path, t.visitors,
        (select e.title from storefront_events e
          where e.company_id = ${args.companyId}
            and e.path = t.path
            and e.ts >= ${dayAgo}
            and e.title is not null
          order by e.ts desc
          limit 1) as title
      from top t
      order by t.visitors desc, t.path
    `;

    // Where live visitors are, one row per city (sessions keep the
    // coordinates rounded to ~1 km, so a city's visitors share a point).
    const locationsQuery = sql`
      select s.country, max(s.region) as region, s.city,
        avg(s.latitude) as latitude, avg(s.longitude) as longitude,
        count(*)::int as visitors
      from storefront_sessions s
      where s.company_id = ${args.companyId}
        and s.last_seen_at >= ${since}
        and s.country is not null
        ${storeSessions}
      group by s.country, s.city
      order by visitors desc, s.country, s.city
      limit 100
    `;

    const activityQuery = sql`
      select e.event, e.path, e.title, e.ts, e.meta
      from storefront_events e
      where e.company_id = ${args.companyId}
        and e.ts >= ${thirtyMinAgo}
        and e.event in ('add_to_cart', 'begin_checkout', 'purchase')
        ${storeEvents}
      order by e.ts desc
      limit 8
    `;

    const [stagesRes, pagesRes, locationsRes, activityRes] = await Promise.all([
      this.db.execute(stagesQuery),
      this.db.execute(pagesQuery),
      this.db.execute(locationsQuery),
      this.db.execute(activityQuery),
    ]);

    const rows = (r: unknown): any[] =>
      Array.isArray((r as any)?.rows) ? (r as any).rows : ((r as any) ?? []);

    const stages = { browsing: 0, cart: 0, checkingOut: 0, purchased: 0 };
    for (const row of rows(stagesRes)) {
      const key = String(row.stage) as keyof typeof stages;
      if (key in stages) stages[key] = Number(row.n ?? 0);
    }
    const visitors =
      stages.browsing + stages.cart + stages.checkingOut + stages.purchased;

    return {
      asOf: now.toISOString(),
      windowMinutes: LIVE_WINDOW_MINUTES,
      visitors,
      stages,
      pages: rows(pagesRes).map((r: any) => ({
        path: String(r.path ?? ''),
        title: r.title ? String(r.title) : '',
        visitors: Number(r.visitors ?? 0),
      })),
      // Visitors whose connection couldn't be placed (or who arrived
      // before locations were recorded) aren't on the map; the admin
      // shows them as "location unknown" from visitors minus these.
      locations: rows(locationsRes).map((r: any) => ({
        country: String(r.country),
        region: r.region ? String(r.region) : null,
        city: r.city ? String(r.city) : null,
        latitude: r.latitude == null ? null : Number(r.latitude),
        longitude: r.longitude == null ? null : Number(r.longitude),
        visitors: Number(r.visitors ?? 0),
      })),
      activity: rows(activityRes).map((r: any) => ({
        event: String(r.event) as 'add_to_cart' | 'begin_checkout' | 'purchase',
        path: r.path ? String(r.path) : '',
        title: r.title ? String(r.title) : '',
        at: new Date(r.ts).toISOString(),
        product:
          r.meta && typeof r.meta === 'object' && 'slug' in r.meta
            ? String((r.meta as { slug: unknown }).slug)
            : null,
      })),
    };
  }
}

/** A visitor counts as "on the website right now" for this long. */
const LIVE_WINDOW_MINUTES = 5;
