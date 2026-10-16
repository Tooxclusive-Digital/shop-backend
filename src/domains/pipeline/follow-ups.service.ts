import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  dealActivities,
  deals,
  pipelineStages,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import { DealAccessService, DealActor } from './deal-access.service';
import { addDays, lagosDayStart, lagosToday } from './follow-up-rules';
import { FollowUpListQueryInput, FollowUpTab } from './inputs';

const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

/** Whoever the follow-up is on: its assignee, else the deal's owner. */
const whoseId = sql`coalesce(${dealActivities.assignedToUserId}, ${deals.ownerUserId})`;

/** A moment as a bound timestamp, for raw SQL. */
const ts = (at: Date) => sql`${at.toISOString()}::timestamptz`;

const isOpen = and(
  isNull(dealActivities.doneAt),
  isNull(dealActivities.cancelledAt),
);

/** The Lagos days the lists split on. */
export function followUpDays(now: Date = new Date()) {
  const today = lagosToday(now);
  // Monday starts the week, as it does for Nigerian businesses.
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return {
    today,
    todayStart: lagosDayStart(today),
    tomorrowStart: lagosDayStart(addDays(today, 1)),
    weekStart: lagosDayStart(addDays(today, -((weekday + 6) % 7))),
  };
}

/**
 * Follow-ups across every store a person works in: what's due (overdue and
 * today), what's coming, and what got done this week. One row per
 * follow-up, not per deal, so a deal with two things to do shows both.
 *
 * Visibility is the deal's: the same scope as the board, so nobody sees a
 * follow-up on a deal they couldn't open.
 */
@Injectable()
export class FollowUpsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
  ) {}

  async list(actor: DealActor, query: FollowUpListQueryInput) {
    if (query.storeId) {
      await this.access.assertStoreAccess(actor, query.storeId);
    }
    const tab = query.tab ?? 'due';
    const limit = Math.min(query.limit ?? DEFAULT_PAGE, MAX_PAGE);
    const offset = Math.max(query.offset ?? 0, 0);
    const days = followUpDays();
    const whose = this.whose(actor, query);
    const base = this.filters(actor, { ...query, whose });

    const [rows, [counted]] = await Promise.all([
      this.db
        .select({
          id: dealActivities.id,
          dealId: deals.id,
          body: dealActivities.body,
          dueAt: dealActivities.dueAt,
          doneAt: dealActivities.doneAt,
          dealTitle: deals.title,
          customerId: deals.customerId,
          customerName: customers.displayName,
          storeId: deals.storeId,
          storeName: stores.name,
          pipelineId: deals.pipelineId,
          stageId: pipelineStages.id,
          stageName: pipelineStages.name,
          stageType: pipelineStages.type,
          // Open stages take their colour by place among the pipeline's
          // open stages, as the board does.
          stageOpenRank: sql<number>`(
            SELECT count(*)::int FROM ${pipelineStages} AS s
            WHERE s.pipeline_id = ${pipelineStages.pipelineId}
              AND s.archived_at IS NULL
              AND s.type = 'open'
              AND s.position < ${pipelineStages.position}
          )`,
          whoseId: sql<string | null>`${whoseId}`,
          whoseName: sql<
            string | null
          >`coalesce(nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), ''), ${users.email})`,
          // Ticking off a live deal's only open follow-up asks for the
          // next one, so the list knows before the click.
          isLast: sql<boolean>`(
            ${dealActivities.doneAt} IS NULL
            AND ${pipelineStages.type} IN ('open', 'on_hold')
            AND NOT EXISTS (
              SELECT 1 FROM ${dealActivities} AS o
              WHERE o.deal_id = ${dealActivities.dealId}
                AND o.id <> ${dealActivities.id}
                AND o.type = 'follow_up'
                AND o.done_at IS NULL
                AND o.cancelled_at IS NULL
            )
          )`,
        })
        .from(dealActivities)
        .innerJoin(deals, eq(deals.id, dealActivities.dealId))
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .innerJoin(stores, eq(stores.id, deals.storeId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .leftJoin(users, sql`${users.id} = ${whoseId}`)
        .where(and(base, this.tabWhere(tab, days)))
        .orderBy(
          tab === 'done'
            ? sql`${dealActivities.doneAt} DESC, ${dealActivities.id} DESC`
            : sql`${dealActivities.dueAt} ASC, ${deals.createdAt} ASC, ${dealActivities.id} ASC`,
        )
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .select({
          overdue: sql<number>`count(*) FILTER (WHERE ${dealActivities.doneAt} IS NULL AND ${dealActivities.dueAt} < ${ts(days.todayStart)})::int`,
          today: sql<number>`count(*) FILTER (WHERE ${dealActivities.doneAt} IS NULL AND ${dealActivities.dueAt} >= ${ts(days.todayStart)} AND ${dealActivities.dueAt} < ${ts(days.tomorrowStart)})::int`,
          upcoming: sql<number>`count(*) FILTER (WHERE ${dealActivities.doneAt} IS NULL AND ${dealActivities.dueAt} >= ${ts(days.tomorrowStart)})::int`,
          done: sql<number>`count(*) FILTER (WHERE ${dealActivities.doneAt} >= ${ts(days.weekStart)})::int`,
        })
        .from(dealActivities)
        .innerJoin(deals, eq(deals.id, dealActivities.dealId))
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .where(
          and(
            base,
            or(
              isNull(dealActivities.doneAt),
              gte(dealActivities.doneAt, days.weekStart),
            ),
          ),
        )
        .execute(),
    ]);

    const counts = {
      overdue: Number(counted?.overdue ?? 0),
      today: Number(counted?.today ?? 0),
      upcoming: Number(counted?.upcoming ?? 0),
      doneThisWeek: Number(counted?.done ?? 0),
    };
    const total =
      tab === 'due'
        ? counts.overdue + counts.today
        : tab === 'upcoming'
          ? counts.upcoming
          : counts.doneThisWeek;

    return {
      tab,
      whose,
      canReadAll: this.access.canReadAll(actor),
      today: days.today,
      counts,
      total,
      hasMore: offset + rows.length < total,
      followUps: rows.map(({ whoseId: id, whoseName: name, ...r }) => ({
        ...r,
        stageOpenRank: Number(r.stageOpenRank),
        isLast: !!r.isLast,
        whose: id ? { id, name: name ?? '', isYou: id === actor.id } : null,
      })),
    };
  }

  /** What's due for this person today, overdue included: the nav badge. */
  async dueCount(actor: DealActor) {
    const days = followUpDays();
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(dealActivities)
      .innerJoin(deals, eq(deals.id, dealActivities.dealId))
      .where(
        and(
          this.filters(actor, { whose: 'mine' }),
          isNull(dealActivities.doneAt),
          lt(dealActivities.dueAt, days.tomorrowStart),
        ),
      )
      .execute();
    return { due: Number(row?.count ?? 0) };
  }

  private whose(
    actor: DealActor,
    query: Pick<FollowUpListQueryInput, 'whose'>,
  ) {
    // Your own by default, unlike the board: this is a to-do list.
    // Without deals.read_all there's nobody else's to switch to.
    if (!this.access.canReadAll(actor)) return 'mine' as const;
    return query.whose ?? 'mine';
  }

  private filters(actor: DealActor, query: FollowUpListQueryInput): SQL {
    const clauses: SQL[] = [
      this.access.scope(actor),
      eq(dealActivities.type, 'follow_up'),
      isNull(dealActivities.cancelledAt),
      isNotNull(dealActivities.dueAt),
    ];
    if (query.storeId) clauses.push(eq(deals.storeId, query.storeId));
    if (query.whose === 'mine') clauses.push(sql`${whoseId} = ${actor.id}`);

    const q = query.q?.trim();
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      clauses.push(
        or(
          ilike(deals.title, like),
          ilike(customers.displayName, like),
          ilike(dealActivities.body, like),
        )!,
      );
    }
    return and(...clauses)!;
  }

  private tabWhere(tab: FollowUpTab, days: ReturnType<typeof followUpDays>) {
    switch (tab) {
      case 'upcoming':
        return and(isOpen, gte(dealActivities.dueAt, days.tomorrowStart));
      case 'done':
        return gte(dealActivities.doneAt, days.weekStart);
      default:
        return and(isOpen, lt(dealActivities.dueAt, days.tomorrowStart));
    }
  }
}
