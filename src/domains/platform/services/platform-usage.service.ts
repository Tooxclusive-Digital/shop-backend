import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';

export type PlatformUsage = {
  asOf: string;
  staff: { accounts: number; active30d: number; active7d: number };
  /** Creates and updates staff made in the admin and apps (audit log). */
  actionsByMonth: { month: string; actions: number; people: number }[];
  store: {
    sessions: number;
    visitors: number;
    sessionsWithOrder: number;
    byMonth: { month: string; sessions: number; visitors: number }[];
    events: { event: string; count: number }[];
  };
  assistant: {
    questions: number;
    people: number;
    ratedGood: number;
    ratedBad: number;
  };
  emails: { sent: number; opened: number; clicked: number };
  catalogue: {
    products: number;
    customers: number;
    subscribers: number;
    deals: number;
  };
  countries: { country: string; merchants: number }[];
};

// Real merchants: not demo stores, not deleted. Same set as the metrics.
const INCLUDED = sql`(select id from companies where not is_demo and deleted_at is null)`;
const TZ = 'Africa/Lagos';

/**
 * How merchants use SalesCenta day to day, beyond the money: staff
 * signing in and working, online-store visits, the assistant, emails. Read live for the support app's dashboard; counts
 * only, no names or content.
 */
@Injectable()
export class PlatformUsageService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async usage(): Promise<PlatformUsage> {
    const [
      staff,
      actions,
      sessions,
      sessionsByMonth,
      events,
      assistant,
      emails,
      catalogue,
      countries,
    ] = await Promise.all([
      this.rows<{ accounts: number; active30d: number; active7d: number }>(sql`
        SELECT count(*)::int AS accounts,
               (count(*) FILTER (WHERE u.last_login >= now() - interval '30 days'))::int AS "active30d",
               (count(*) FILTER (WHERE u.last_login >= now() - interval '7 days'))::int AS "active7d"
        FROM users u WHERE u.company_id IN ${INCLUDED}
      `),
      this.rows<{ month: string; actions: number; people: number }>(sql`
        SELECT to_char(date_trunc('month', a.timestamp), 'YYYY-MM') AS month,
               count(*)::int AS actions, count(DISTINCT a.user_id)::int AS people
        FROM audit_logs a WHERE a.company_id IN ${INCLUDED}
        GROUP BY 1 ORDER BY 1
      `),
      this.rows<{ sessions: number; visitors: number; with_order: number }>(sql`
        SELECT count(*)::int AS sessions, count(DISTINCT s.ip_hash)::int AS visitors,
               (count(*) FILTER (WHERE s.order_id IS NOT NULL))::int AS with_order
        FROM storefront_sessions s WHERE s.company_id IN ${INCLUDED}
          AND s.robot IS NULL
      `),
      this.rows<{ month: string; sessions: number; visitors: number }>(sql`
        SELECT to_char(date_trunc('month', s.first_seen_at AT TIME ZONE ${TZ}), 'YYYY-MM') AS month,
               count(*)::int AS sessions, count(DISTINCT s.ip_hash)::int AS visitors
        FROM storefront_sessions s WHERE s.company_id IN ${INCLUDED}
          AND s.robot IS NULL
        GROUP BY 1 ORDER BY 1
      `),
      this.rows<{ event: string; count: number }>(sql`
        SELECT e.event, count(*)::int AS count
        FROM storefront_events e WHERE e.company_id IN ${INCLUDED}
          AND NOT EXISTS (
            SELECT 1 FROM storefront_sessions s
            WHERE s.company_id = e.company_id AND s.session_id = e.session_id
              AND s.robot IS NOT NULL
          )
        GROUP BY 1 ORDER BY 2 DESC
      `),
      this.rows<{
        questions: number;
        people: number;
        good: number;
        bad: number;
      }>(sql`
        SELECT count(*)::int AS questions, count(DISTINCT l.user_id)::int AS people,
               (count(*) FILTER (WHERE l.rating = 'good'))::int AS good,
               (count(*) FILTER (WHERE l.rating = 'bad'))::int AS bad
        FROM assistant_logs l WHERE l.company_id IN ${INCLUDED}
      `),
      this.rows<{ sent: number; opened: number; clicked: number }>(sql`
        SELECT (count(*) FILTER (WHERE c.event_type = 'sent'))::int AS sent,
               (count(*) FILTER (WHERE c.event_type = 'opened'))::int AS opened,
               (count(*) FILTER (WHERE c.event_type = 'clicked'))::int AS clicked
        FROM campaign_events c WHERE c.company_id IN ${INCLUDED}
      `),
      this.rows<PlatformUsage['catalogue']>(sql`
        SELECT
          (SELECT count(*)::int FROM products p WHERE p.company_id IN ${INCLUDED} AND p.deleted_at IS NULL) AS products,
          (SELECT count(*)::int FROM customers cu WHERE cu.company_id IN ${INCLUDED}) AS customers,
          (SELECT count(*)::int FROM subscribers s WHERE s.company_id IN ${INCLUDED} AND s.status = 'subscribed') AS subscribers,
          (SELECT count(*)::int FROM deals d WHERE d.company_id IN ${INCLUDED} AND d.archived_at IS NULL) AS deals
      `),
      this.rows<{ country: string; merchants: number }>(sql`
        SELECT coalesce(nullif(c.country, ''), 'Unknown') AS country, count(*)::int AS merchants
        FROM companies c WHERE c.id IN ${INCLUDED}
        GROUP BY 1 ORDER BY 2 DESC
      `),
    ]);

    return {
      asOf: new Date().toISOString(),
      staff: staff[0] ?? { accounts: 0, active30d: 0, active7d: 0 },
      actionsByMonth: actions,
      store: {
        sessions: sessions[0]?.sessions ?? 0,
        visitors: sessions[0]?.visitors ?? 0,
        sessionsWithOrder: sessions[0]?.with_order ?? 0,
        byMonth: sessionsByMonth,
        events,
      },
      assistant: {
        questions: assistant[0]?.questions ?? 0,
        people: assistant[0]?.people ?? 0,
        ratedGood: assistant[0]?.good ?? 0,
        ratedBad: assistant[0]?.bad ?? 0,
      },
      emails: emails[0] ?? { sent: 0, opened: 0, clicked: 0 },
      catalogue: catalogue[0] ?? {
        products: 0,
        customers: 0,
        subscribers: 0,
        deals: 0,
      },
      countries,
    };
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    const res = await this.db.execute(query);
    return (
      Array.isArray(res) ? res : ((res as { rows?: T[] }).rows ?? [])
    ) as T[];
  }
}
