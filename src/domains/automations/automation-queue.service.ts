import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { lagosToday } from 'src/domains/pipeline/follow-up-rules';
import {
  NO_SECOND,
  RuleSetting,
  waitHours,
  type Channel,
  type RuleKey,
} from './automation-rules';
import { firstName, itemsPhrase } from './automation-messages';

/** Whose items to read: everyone's, or one person's deals. */
export type QueueScope = { userId: string | null };

export type QueueItem = {
  rule: RuleKey;
  subjectId: string;
  step: string;
  /** One per message and subject: see automation_actions.dedupe_key. */
  dedupeKey: string;
  name: string;
  firstName: string | null;
  /** What it's about: "Corner sofa", "INV-0231", "#1047". */
  item: string;
  /** True minor units (kobo). */
  amountMinor: number | null;
  currency: string;
  /** When the wait started: the quote went out, the invoice fell due. */
  since: Date;
  dealId: string | null;
  ownerId: string | null;
  ownerName: string | null;
  customerId: string | null;
  email: string | null;
  phone: string | null;
  /** An earlier email about it didn't go. */
  failed: boolean;
  data: Record<string, unknown>;
};

export type StockLine = {
  variantId: string;
  name: string;
  left: number;
  sold: number;
  quantity: number;
};

/** Messages that count as someone having been in touch. */
export const CONTACT_TYPES = [
  'call',
  'whatsapp',
  'instagram',
  'email',
  'visit',
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A thank-you or an invoice reminder this late isn't sent at all. */
const LATE_DAYS = { after: 14, invoice: 30, reply: 30 };
const REPLY_AUTO_DAYS = 7;
const TOP_SELLERS = 20;
const STOCK_WINDOW_DAYS = 30;
/** Fewer sales than this in a month says nothing about how fast it sells. */
const MIN_SOLD = 3;
/** Once ordered, stock stays off the list while the delivery comes. */
const STOCK_ORDERED_DAYS = 14;
const LIMIT = 500;

const contactTypes = sql.join(
  CONTACT_TYPES.map((t) => sql`${t}`),
  sql`, `,
);
const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;
const daysAgo = (now: Date, days: number) =>
  at(new Date(now.getTime() - days * DAY_MS));

/** Who it's for, when the customer's name was never taken. */
export const NO_NAME = 'Customer';

const ownerName = sql`coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email)`;

/** The last time anyone was in touch on the deal `d`. */
const lastContact = sql`(
  SELECT max(a.occurred_at) FROM deal_activities a
  WHERE a.deal_id = d.id AND a.type::text IN (${contactTypes})
)`;

/** Nothing has been done or skipped about it: a failed email still waits. */
const untouched = (rule: RuleKey, subject: SQL, step?: SQL) => sql`NOT EXISTS (
  SELECT 1 FROM automation_actions x
  WHERE x.rule = ${rule} AND x.subject_id = ${subject}
    ${step ? sql`AND x.step = ${step}` : sql``}
    AND x.status <> 'failed'
)`;

const failedBefore = (
  rule: RuleKey,
  subject: SQL,
  step: SQL,
) => sql<boolean>`EXISTS (
  SELECT 1 FROM automation_actions x
  WHERE x.rule = ${rule} AND x.subject_id = ${subject} AND x.step = ${step}
    AND x.status = 'failed'
)`;

function scoped(scope: QueueScope): SQL {
  if (!scope.userId) return sql`true`;
  return sql`(d.owner_user_id = ${scope.userId} OR EXISTS (
    SELECT 1 FROM deal_collaborators dc
    WHERE dc.deal_id = d.id AND dc.user_id = ${scope.userId}
  ))`;
}

type Row = Record<string, any>;

/**
 * What each automation has to deal with right now, read from the quotes,
 * deals, orders, invoices and stock themselves. Nothing is queued up in
 * advance, so an answered quote or a paid invoice simply isn't here the
 * next time anyone looks.
 */
@Injectable()
export class AutomationQueueService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async list(
    storeId: string,
    rule: RuleKey,
    setting: RuleSetting,
    scope: QueueScope = { userId: null },
    now: Date = new Date(),
  ): Promise<QueueItem[]> {
    if (setting.mode === 'off') return [];
    switch (rule) {
      case 'reply':
        return this.replies(storeId, setting, scope, now);
      case 'quote':
        return this.quotes(storeId, setting, scope, now);
      case 'quiet':
        return this.quiet(storeId, setting, scope, now);
      case 'after':
        return this.after(storeId, setting, scope, now);
      case 'invoice':
        return this.invoices(storeId, setting, now);
      case 'orders':
        return this.orders(storeId, setting, now);
      case 'stock':
        return this.stock(storeId, setting, now);
      default:
        // Deals, weekly, carts and reviews never leave anything waiting.
        return [];
    }
  }

  private async rows(query: SQL): Promise<Row[]> {
    const res = await this.db.execute(query);
    return (Array.isArray(res) ? res : (res as any).rows) as Row[];
  }

  private item(
    rule: RuleKey,
    r: Row,
    rest: Pick<QueueItem, 'step' | 'dedupeKey'> & Partial<QueueItem>,
  ): QueueItem {
    const email = (r.email as string | null)?.trim() || null;
    return {
      rule,
      subjectId: r.id,
      name: r.name?.trim() || NO_NAME,
      firstName: firstName(
        { firstName: r.first_name, type: r.customer_type },
        r.name,
      ),
      item: '',
      amountMinor: null,
      currency: r.currency || 'NGN',
      since: new Date(r.since),
      dealId: r.deal_id ?? null,
      ownerId: r.owner_id ?? null,
      ownerName: r.owner_name ?? null,
      email: r.email_bounced ? null : email,
      customerId: (r.customer_id as string | null) ?? null,
      phone: (r.phone as string | null)?.trim() || null,
      failed: r.failed === true,
      data: {},
      ...rest,
    };
  }

  /** Website enquiries nobody has answered, moved along or priced. */
  private async replies(
    storeId: string,
    { config }: RuleSetting,
    scope: QueueScope,
    now: Date,
  ) {
    const cutoff = new Date(
      now.getTime() - waitHours(config.wait) * 60 * 60 * 1000,
    );
    const rows = await this.rows(sql`
      SELECT d.id, d.id AS deal_id, d.title, d.value_minor, d.currency,
        d.created_at AS since, d.owner_user_id AS owner_id,
        ${ownerName} AS owner_name, c.display_name AS name, c.first_name,
        c.type::text AS customer_type, c.billing_email AS email,
        c.email_bounced, c.phone, c.id AS customer_id, q.customer_note AS note, q.items,
        ${failedBefore('reply', sql`d.id`, sql`'first'`)} AS failed
      FROM deals d
      JOIN pipeline_stages st ON st.id = d.stage_id
      JOIN customers c ON c.id = d.customer_id
      LEFT JOIN users u ON u.id = d.owner_user_id
      LEFT JOIN LATERAL (
        SELECT qr.customer_note, qr.sent_at,
          (SELECT array_agg(i.name_snapshot ORDER BY i.position)
            FROM quote_request_items i
            WHERE i.quote_request_id = qr.id AND i.deleted_at IS NULL) AS items
        FROM quote_requests qr
        WHERE qr.deal_id = d.id AND qr.deleted_at IS NULL
        ORDER BY qr.created_at DESC LIMIT 1
      ) q ON true
      WHERE d.store_id = ${storeId} AND d.archived_at IS NULL
        AND d.source = 'website' AND st.type = 'open'
        AND st.trigger IS DISTINCT FROM 'quote_sent'
        AND q.sent_at IS NULL
        AND d.created_at BETWEEN ${daysAgo(now, LATE_DAYS.reply)} AND ${at(cutoff)}
        AND ${lastContact} IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM deal_activities m
          WHERE m.deal_id = d.id AND m.type = 'stage_change'
        )
        AND ${untouched('reply', sql`d.id`)}
        AND ${scoped(scope)}
      ORDER BY d.value_minor DESC, d.created_at
      LIMIT ${LIMIT}`);
    return rows.map((r) =>
      this.item('reply', r, {
        step: 'first',
        dedupeKey: `reply:${r.id}:first`,
        item: r.title,
        amountMinor: Number(r.value_minor) || null,
        data: { note: r.note ?? null, items: itemsPhrase(r.items ?? []) },
      }),
    );
  }

  /**
   * Quotes with no answer. Only ones known to have gone out: emailed from
   * SalesCenta, or on a deal someone moved to the "quote sent" stage. A
   * quote still being worked on must never be chased.
   */
  private async quotes(
    storeId: string,
    { config }: RuleSetting,
    scope: QueueScope,
    now: Date,
  ) {
    const second = Number(config.second);
    const rows = await this.rows(sql`
      SELECT * FROM (
        SELECT s.*, x1.status AS first_status, x1.created_at AS first_at,
          x2.status AS second_status,
          greatest(s.sent, s.contact) AS since
        FROM (
          SELECT q.id, q.deal_id, q.quote_number, q.total_minor, q.currency,
            q.expires_at, q.created_at,
            greatest(
              q.sent_at AT TIME ZONE 'UTC',
              CASE WHEN st.trigger = 'quote_sent' THEN d.stage_entered_at END
            ) AS sent,
            ${lastContact} AS contact,
            d.owner_user_id AS owner_id, ${ownerName} AS owner_name,
            coalesce(c.display_name, q.customer_name) AS name,
            c.first_name, c.type::text AS customer_type,
            coalesce(nullif(trim(c.billing_email), ''), q.customer_email) AS email,
            coalesce(c.email_bounced, false) AS email_bounced, c.phone, c.id AS customer_id,
            (SELECT array_agg(i.name_snapshot ORDER BY i.position)
              FROM quote_request_items i
              WHERE i.quote_request_id = q.id AND i.deleted_at IS NULL) AS items
          FROM quote_requests q
          LEFT JOIN deals d ON d.id = q.deal_id
          LEFT JOIN pipeline_stages st ON st.id = d.stage_id
          LEFT JOIN customers c ON c.id = coalesce(q.customer_id, d.customer_id)
          LEFT JOIN users u ON u.id = d.owner_user_id
          WHERE q.store_id = ${storeId}
            AND q.deleted_at IS NULL AND q.archived_at IS NULL
            AND q.status NOT IN ('archived', 'converted')
            AND q.converted_at IS NULL AND q.accepted_at IS NULL
            AND (
              d.id IS NULL OR (
                d.archived_at IS NULL AND st.type = 'open' AND (
                  st.trigger = 'quote_sent'
                  OR d.stage_entered_at <= (q.sent_at AT TIME ZONE 'UTC') + interval '1 minute'
                )
              )
            )
            AND ${scope.userId ? sql`d.id IS NOT NULL AND ${scoped(scope)}` : sql`true`}
        ) s
        LEFT JOIN automation_actions x1 ON x1.store_id = ${storeId}
          AND x1.dedupe_key = 'quote:' || s.id || ':first'
        LEFT JOIN automation_actions x2 ON x2.store_id = ${storeId}
          AND x2.dedupe_key = 'quote:' || s.id || ':second'
        WHERE s.sent IS NOT NULL
      ) w
      WHERE (
        (w.first_status IS NULL OR w.first_status = 'failed')
        AND w.since BETWEEN ${daysAgo(now, Number(config.old))}
          AND ${daysAgo(now, Number(config.first))}
      ) ${
        second === NO_SECOND
          ? sql``
          : sql`OR (
        w.first_status = 'done'
        AND (w.second_status IS NULL OR w.second_status = 'failed')
        AND w.first_at BETWEEN ${daysAgo(now, second + Number(config.old))}
          AND ${daysAgo(now, second)}
        -- Someone has been in touch since: it's theirs now.
        AND (w.contact IS NULL OR w.contact <= w.first_at + interval '5 minutes')
      )`
      }
      ORDER BY w.total_minor DESC, w.since
      LIMIT ${LIMIT}`);
    return rows.map((r) => {
      const step = r.first_status === 'done' ? 'second' : 'first';
      return this.item('quote', r, {
        step,
        dedupeKey: `quote:${r.id}:${step}`,
        item: itemsPhrase(r.items ?? []) || r.quote_number || 'Quote',
        // Quote totals are kept in naira, whatever the column is called.
        amountMinor: Math.round(Number(r.total_minor) * 100) || null,
        failed: r.first_status === 'failed' || r.second_status === 'failed',
        data: {
          number: r.quote_number,
          items: itemsPhrase(r.items ?? []),
          sentAt: new Date(r.sent).toISOString(),
          contactAt: r.contact ? new Date(r.contact).toISOString() : null,
          expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
        },
      });
    });
  }

  /** Live deals nobody has touched, with nothing planned. */
  private async quiet(
    storeId: string,
    { config }: RuleSetting,
    scope: QueueScope,
    now: Date,
  ) {
    const wait = Number(config.wait);
    const rows = await this.rows(sql`
      SELECT * FROM (
        SELECT d.id, d.id AS deal_id, d.title, d.value_minor, d.currency,
          d.owner_user_id AS owner_id, ${ownerName} AS owner_name,
          c.display_name AS name, c.first_name, c.type::text AS customer_type,
          c.billing_email AS email, c.email_bounced, c.phone, c.id AS customer_id,
          st.name AS stage_name,
          greatest(d.created_at, d.stage_entered_at, (
            SELECT max(greatest(a.occurred_at, a.created_at))
            FROM deal_activities a
            WHERE a.deal_id = d.id AND a.cancelled_at IS NULL
              AND (a.created_by_user_id IS NOT NULL OR a.type::text IN (${contactTypes}))
          )) AS since
        FROM deals d
        JOIN pipeline_stages st ON st.id = d.stage_id
        JOIN customers c ON c.id = d.customer_id
        LEFT JOIN users u ON u.id = d.owner_user_id
        WHERE d.store_id = ${storeId} AND d.archived_at IS NULL
          AND st.type IN ('open', 'on_hold')
          AND (d.next_follow_up_at IS NULL OR d.next_follow_up_at < ${at(now)})
          AND ${scoped(scope)}
      ) w
      WHERE w.since < ${daysAgo(now, wait)}
        AND NOT EXISTS (
          SELECT 1 FROM automation_actions x
          WHERE x.rule = 'quiet' AND x.subject_id = w.id
            AND x.created_at > ${daysAgo(now, wait)}
        )
      ORDER BY w.value_minor DESC, w.since
      LIMIT ${LIMIT}`);
    return rows.map((r) =>
      this.item('quiet', r, {
        step: 'close',
        dedupeKey: `quiet:${r.id}:${lagosToday(new Date(r.since))}:${lagosToday(now)}`,
        item: r.title,
        amountMinor: Number(r.value_minor) || null,
        data: { stage: r.stage_name },
      }),
    );
  }

  /** Won deals whose goods arrived a while ago: a thank-you, then a check-in. */
  private async after(
    storeId: string,
    { config }: RuleSetting,
    scope: QueueScope,
    now: Date,
  ) {
    const window = (days: number) =>
      sql`BETWEEN ${daysAgo(now, days + LATE_DAYS.after)} AND ${daysAgo(now, days)}`;
    const thanks = Number(config.thanks);
    const check = Number(config.check);
    const rows = await this.rows(sql`
      SELECT * FROM (
        SELECT d.id, d.id AS deal_id, d.title, d.value_minor, d.currency,
          d.owner_user_id AS owner_id, ${ownerName} AS owner_name,
          c.display_name AS name, c.first_name, c.type::text AS customer_type,
          c.billing_email AS email, c.email_bounced, c.phone, c.id AS customer_id, o.items,
          CASE WHEN o.id IS NULL THEN d.won_at
            WHEN o.status = 'fulfilled' THEN coalesce(o.delivered_at, o.fulfilled_at)
          END AS since
        FROM deals d
        JOIN pipeline_stages st ON st.id = d.stage_id
        JOIN customers c ON c.id = d.customer_id
        LEFT JOIN users u ON u.id = d.owner_user_id
        LEFT JOIN LATERAL (
          SELECT ord.id, ord.status, ord.fulfilled_at, od.delivered_at,
            (SELECT array_agg(oi.name ORDER BY oi.created_at)
              FROM order_items oi WHERE oi.order_id = ord.id) AS items
          FROM quote_requests q
          JOIN orders ord ON ord.id = q.converted_order_id
          LEFT JOIN order_deliveries od ON od.order_id = ord.id
          WHERE q.deal_id = d.id AND q.deleted_at IS NULL
          ORDER BY ord.created_at DESC LIMIT 1
        ) o ON true
        WHERE d.store_id = ${storeId} AND d.archived_at IS NULL
          AND st.type = 'won'
          AND ${scoped(scope)}
      ) w
      CROSS JOIN LATERAL (
        SELECT CASE WHEN w.since ${window(check)} THEN 'check'
          WHEN w.since ${window(thanks)} THEN 'thanks' END AS step
      ) s
      WHERE s.step IS NOT NULL AND ${untouched('after', sql`w.id`, sql`s.step`)}
      ORDER BY w.value_minor DESC, w.since
      LIMIT ${LIMIT}`);
    return rows.map((r) =>
      this.item('after', r, {
        step: r.step,
        dedupeKey: `after:${r.id}:${r.step}`,
        item: r.title,
        amountMinor: Number(r.value_minor) || null,
        // What they bought, off the order: a deal's title is the team's
        // own words, and never goes in a message.
        data: { items: itemsPhrase(r.items ?? []) },
      }),
    );
  }

  private async invoices(storeId: string, { config }: RuleSetting, now: Date) {
    const wait = Number(config.wait);
    const rows = await this.rows(sql`
      SELECT i.id, i.number, i.balance_minor, i.currency, i.due_at AS since,
        i.issued_at, c.display_name AS name, c.first_name,
        c.type::text AS customer_type, c.billing_email AS email,
        c.email_bounced, c.phone, c.id AS customer_id,
        i.customer_snapshot->>'name' AS snapshot_name,
        ${failedBefore('invoice', sql`i.id`, sql`'first'`)} AS failed
      FROM invoices i
      LEFT JOIN customers c ON c.id = i.customer_id
      WHERE i.store_id = ${storeId} AND i.type = 'invoice'
        AND i.status IN ('issued', 'partially_paid') AND i.balance_minor > 0
        AND i.due_at BETWEEN ${daysAgo(now, wait + LATE_DAYS.invoice)}
          AND ${daysAgo(now, wait)}
        AND ${untouched('invoice', sql`i.id`)}
      ORDER BY i.balance_minor DESC, i.due_at
      LIMIT ${LIMIT}`);
    return rows.map((r) =>
      this.item(
        'invoice',
        { ...r, name: r.name ?? r.snapshot_name },
        {
          step: 'first',
          dedupeKey: `invoice:${r.id}:first`,
          item: r.number ?? 'Invoice',
          amountMinor: Number(r.balance_minor),
          data: {
            number: r.number,
            issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : null,
          },
        },
      ),
    );
  }

  /** Paid for, and still not marked as sent. */
  private async orders(storeId: string, { config }: RuleSetting, now: Date) {
    const today = lagosToday(now);
    const rows = await this.rows(sql`
      SELECT o.id, o.order_number, o.total, o.currency,
        coalesce(o.paid_at, o.created_at) AS since,
        c.display_name AS name, c.first_name, c.type::text AS customer_type,
        c.billing_email AS email, c.email_bounced, c.phone, c.id AS customer_id
      FROM orders o
      LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.store_id = ${storeId} AND o.status = 'paid'
        AND coalesce(o.paid_at, o.created_at)
          BETWEEN ${daysAgo(now, Number(config.old))}
          AND ${daysAgo(now, Number(config.wait))}
        AND EXISTS (
          SELECT 1 FROM order_items oi
          WHERE oi.order_id = o.id AND oi.product_id IS NOT NULL
        )
        AND ${untouched('orders', sql`o.id`, sql`${today}`)}
      ORDER BY since DESC
      LIMIT ${LIMIT}`);
    return rows.map((r) =>
      this.item('orders', r, {
        // "Not today": it's back tomorrow.
        step: today,
        dedupeKey: `orders:${r.id}:${today}`,
        item: `#${String(r.order_number).replace(/^#/, '')}`,
        amountMinor: Math.round(Number(r.total) * 100),
      }),
    );
  }

  /**
   * Best sellers that will run out inside the wait, going by the last 30
   * days. One item for the lot: it's one order to a supplier.
   */
  private async stock(storeId: string, { config }: RuleSetting, now: Date) {
    const today = lagosToday(now);
    const rows = await this.rows(sql`
      WITH sold AS (
        SELECT oi.variant_id, sum(oi.quantity) AS sold,
          sum(oi.line_total) AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.store_id = ${storeId} AND o.status IN ('paid', 'fulfilled')
          AND o.created_at >= ${daysAgo(now, STOCK_WINDOW_DAYS)}
          AND oi.variant_id IS NOT NULL
        GROUP BY oi.variant_id
        ORDER BY revenue DESC
        LIMIT ${TOP_SELLERS}
      ), held AS (
        SELECT i.product_variant_id AS variant_id,
          sum(i.available - i.reserved - i.safety_stock) AS stock_left
        FROM inventory_items i
        JOIN inventory_locations l ON l.id = i.location_id
          AND l.is_active AND l.deleted_at IS NULL
        WHERE i.store_id = ${storeId}
          AND i.product_variant_id IN (SELECT variant_id FROM sold)
        GROUP BY i.product_variant_id
      )
      SELECT s.variant_id, s.sold, h.stock_left, p.name, v.title
      FROM sold s
      JOIN held h ON h.variant_id = s.variant_id
      JOIN product_variants v ON v.id = s.variant_id
      JOIN products p ON p.id = v.product_id
      WHERE s.sold >= ${MIN_SOLD} AND p.deleted_at IS NULL
        AND p.status = 'active'
        -- Made to order is sold without ever being stocked.
        AND EXISTS (
          SELECT 1 FROM inventory_movements m
          WHERE m.product_variant_id = s.variant_id AND m.delta_available > 0
        )
        AND h.stock_left < s.sold::numeric / ${STOCK_WINDOW_DAYS} * ${Number(config.wait)}
        AND NOT EXISTS (
          SELECT 1 FROM automation_actions x
          WHERE x.store_id = ${storeId} AND x.rule = 'stock'
            AND x.status = 'done'
            AND x.created_at > ${daysAgo(now, STOCK_ORDERED_DAYS)}
            AND x.data->'variantIds' ? s.variant_id::text
        )
        AND NOT EXISTS (
          SELECT 1 FROM automation_actions x
          WHERE x.store_id = ${storeId} AND x.rule = 'stock' AND x.step = ${today}
        )
      ORDER BY s.revenue DESC`);
    if (!rows.length) return [];
    const lines: StockLine[] = rows.map((r) => {
      const left = Math.max(0, Number(r.stock_left));
      const sold = Number(r.sold);
      return {
        variantId: r.variant_id,
        name:
          r.title && r.title !== 'Default Title' && r.title !== r.name
            ? `${r.name}, ${r.title}`
            : r.name,
        left,
        sold,
        // Another month's worth, going by the last one.
        quantity: Math.max(1, sold - left),
      };
    });
    return [
      this.item(
        'stock',
        {
          id: storeId,
          since: now,
          name:
            lines.length === 1 ? '1 top seller' : `${lines.length} top sellers`,
        },
        {
          step: today,
          dedupeKey: `stock:${storeId}:${today}`,
          item: itemsPhrase(lines.map((l) => l.name)),
          firstName: null,
          data: { lines, variantIds: lines.map((l) => l.variantId) },
        },
      ),
    ];
  }
}

/** How a person would get in touch: email where there is one. */
export function channelFor(
  item: Pick<QueueItem, 'rule' | 'email' | 'phone'>,
  setting: RuleSetting,
): Channel | null {
  if (item.rule === 'stock') return 'whatsapp';
  if (item.rule === 'reply' && setting.config.by === 'whatsapp' && item.phone) {
    return 'whatsapp';
  }
  if (item.email) return 'email';
  return item.phone ? 'whatsapp' : null;
}

/**
 * Whether the automation sends this one itself. The rest wait for a
 * person: everything on 'ask', and on 'auto' whoever has no email
 * address, or whose email didn't go.
 */
export function goesByItself(
  item: QueueItem,
  setting: RuleSetting,
  now: Date = new Date(),
): boolean {
  if (setting.mode !== 'auto') return false;
  if (item.rule === 'quiet') return true;
  if (item.rule === 'reply') {
    if (setting.config.by !== 'email') return false;
    // A first reply weeks late needs a person's apology, not a template.
    if (now.getTime() - item.since.getTime() > REPLY_AUTO_DAYS * DAY_MS) {
      return false;
    }
  }
  return !!item.email && !item.failed;
}

/** Whether it's put in front of someone at all. */
export function waitsForPerson(item: QueueItem, setting: RuleSetting): boolean {
  if (goesByItself(item, setting)) return false;
  if (item.rule === 'quote' && !item.email) {
    return setting.config.noEmail !== 'skip';
  }
  return true;
}
