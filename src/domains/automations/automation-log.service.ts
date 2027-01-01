import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { addDays, lagosToday } from 'src/domains/pipeline/follow-up-rules';
import { RULE_KEYS, type RuleKey } from './automation-rules';

export type LogEntry = {
  rule: RuleKey;
  /** What happened, for the screen's own use: 'emailed', 'moved', ... */
  event: string;
  text: string;
  count: number;
  /** False for what a person did with something it gave them. */
  byItself: boolean;
  day: string;
  at: Date;
};

type Row = {
  rule: RuleKey;
  event: string;
  auto: boolean;
  day: string;
  at: Date | string;
  count: number | string;
  person: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const customers = (n: number) => `${n} ${n === 1 ? 'customer' : 'customers'}`;
const many = (n: number, one: string, more = `${one}s`) =>
  `${n} ${n === 1 ? one : more}`;

/**
 * How much of each automation's work got done today, and this week from
 * Monday: what it did by itself, and what people did with what it gave
 * them.
 */
export function doneCounts(
  log: Pick<LogEntry, 'rule' | 'day' | 'count'>[],
  now: Date = new Date(),
): (rule: RuleKey) => { today: number; week: number } {
  const today = lagosToday(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7));
  const sum = (rule: RuleKey, from: string) =>
    log
      .filter((e) => e.rule === rule && e.day >= from)
      .reduce((n, e) => n + e.count, 0);
  return (rule) => ({ today: sum(rule, today), week: sum(rule, monday) });
}

/** One line of the record, in words. */
export function describe(
  rule: RuleKey,
  event: string,
  n: number,
  auto: boolean,
  /** The one person behind it; null for several people, or none. */
  person: string | null = null,
): string {
  const who = person ?? 'The team';
  const wrote = (what: string) =>
    auto
      ? `Emailed ${customers(n)} ${what}`
      : `${who} messaged ${customers(n)} ${what}`;
  switch (`${rule}:${event}`) {
    case 'reply:sent':
      return auto
        ? `Answered ${many(n, 'enquiry', 'enquiries')} by email`
        : `${who} answered ${many(n, 'enquiry', 'enquiries')}`;
    case 'quote:sent':
      return wrote(n === 1 ? 'about their quote' : 'about their quotes');
    case 'invoice:sent':
      return wrote(
        n === 1 ? 'about a late invoice' : 'about their late invoices',
      );
    case 'quiet:closed':
      return auto
        ? `Closed ${many(n, 'deal')} that went quiet`
        : `${who} closed ${many(n, 'quiet deal')}`;
    case 'orders:sent':
      return `${who} marked ${many(n, 'order')} as sent`;
    case 'stock:sent':
      return `${who} sent a supplier order`;
    case 'weekly:sent':
      return `Emailed the weekly summary to ${many(n, 'person', 'people')}`;
    case 'deals:owner':
      return `Gave ${many(n, 'new deal')} an owner`;
    case 'deals:tick':
      return `Ticked off ${many(n, 'follow-up')}, because someone logged a call or message`;
    case 'deals:moved':
      return `Moved ${many(n, 'deal')} along, because the sale did`;
    case 'review:sent':
      return `Asked ${customers(n)} for a review`;
    case 'cart:sent':
      return `Emailed ${customers(n)} about the carts they left`;
    default:
      return `Did ${many(n, 'thing')}`;
  }
}

/**
 * What the automations did, a day at a time: from their own records, and
 * from the deal moves, review requests and cart reminders kept elsewhere.
 */
@Injectable()
export class AutomationLogService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * @param userId only what's on this person's deals or was done by them,
   * for someone who doesn't see everyone's.
   */
  async list(
    companyId: string,
    storeId: string,
    opts: { userId?: string | null; days?: number; now?: Date } = {},
  ): Promise<LogEntry[]> {
    const now = opts.now ?? new Date();
    const from = new Date(now.getTime() - (opts.days ?? 14) * DAY_MS);
    const since = sql`${from.toISOString()}::timestamptz`;
    const userId = opts.userId ?? null;
    const day = (at: SQL) =>
      sql`to_char(${at} AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD')`;
    const mine = (dealId: SQL) =>
      userId
        ? sql`AND EXISTS (
            SELECT 1 FROM deals d WHERE d.id = ${dealId}
              AND (d.owner_user_id = ${userId} OR EXISTS (
                SELECT 1 FROM deal_collaborators dc
                WHERE dc.deal_id = d.id AND dc.user_id = ${userId}))
          )`
        : sql``;

    const parts: SQL[] = [
      sql`
        SELECT a.rule::text AS rule,
          CASE WHEN a.rule = 'deals' THEN a.step
            WHEN a.rule = 'quiet' THEN 'closed' ELSE 'sent' END AS event,
          (a.by_user_id IS NULL) AS auto,
          ${day(sql`a.created_at`)} AS day, max(a.created_at) AS at,
          sum(CASE WHEN a.data ? 'count' THEN (a.data->>'count')::int ELSE 1 END)::int AS count,
          CASE WHEN count(DISTINCT a.by_user_id) = 1
            THEN max(coalesce(nullif(trim(u.first_name), ''), u.email)) END AS person
        FROM automation_actions a
        LEFT JOIN users u ON u.id = a.by_user_id
        WHERE a.store_id = ${storeId} AND a.status = 'done'
          AND a.created_at >= ${since}
          -- Not one that has since been taken away.
          AND a.rule IN (${sql.join(
            RULE_KEYS.map((key) => sql`${key}`),
            sql`, `,
          )})
          ${userId ? sql`AND (a.by_user_id = ${userId} OR (true ${mine(sql`a.deal_id`)}))` : sql``}
        GROUP BY 1, 2, 3, 4`,
      sql`
        SELECT 'deals', 'moved', true, ${day(sql`m.occurred_at`)},
          max(m.occurred_at), count(*)::int, NULL
        FROM deal_activities m
        JOIN deals dd ON dd.id = m.deal_id
        WHERE dd.store_id = ${storeId} AND m.type = 'stage_change'
          AND m.created_by_user_id IS NULL AND m.occurred_at >= ${since}
          AND m.meta->>'trigger' <> 'quiet'
          ${mine(sql`m.deal_id`)}
        GROUP BY 4`,
    ];
    if (!userId) {
      parts.push(
        sql`
        SELECT 'review', 'sent', true, ${day(sql`r.emailed_at`)},
          max(r.emailed_at), count(*)::int, NULL
        FROM review_requests r
        WHERE r.store_id = ${storeId} AND r.emailed_at >= ${since}
        GROUP BY 4`,
        sql`
        SELECT 'cart', 'sent', true, ${day(sql`k.recovery_sent_at`)},
          max(k.recovery_sent_at), count(*)::int, NULL
        FROM carts k
        WHERE k.company_id = ${companyId} AND k.store_id = ${storeId}
          AND k.recovery_sent_at >= ${since}
        GROUP BY 4`,
      );
    }

    const res = await this.db.execute(sql`
      SELECT * FROM (${sql.join(parts, sql` UNION ALL `)}) e
      ORDER BY e.at DESC`);
    const rows = (Array.isArray(res) ? res : (res as any).rows) as Row[];
    return rows.map((r) => {
      const count = Number(r.count);
      return {
        rule: r.rule,
        event: r.event,
        text: describe(r.rule, r.event, count, r.auto, r.person),
        count,
        byItself: r.auto,
        day: r.day,
        at: new Date(r.at),
      };
    });
  }
}
