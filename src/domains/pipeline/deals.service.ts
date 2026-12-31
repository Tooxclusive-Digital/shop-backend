import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  dealActivities,
  deals,
  invoices,
  orders,
  pipelineStages,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { normalizeGuestPhone } from 'src/domains/customers/guest-phone';
import {
  DealAccessService,
  DealActor,
  onDeal,
  TxOrDb,
} from './deal-access.service';
import { PipelineService, StageRow } from './pipeline.service';
import {
  addDays,
  decideFollowUp,
  isDay,
  lagosDayStart,
  lagosMonthStart,
  lagosToday,
  needsFollowUp,
  nextMonth,
} from './follow-up-rules';
import {
  cancelOpenFollowUps,
  createFollowUp,
  syncNextFollowUp,
} from './deal-follow-ups';
import { STALE_DEAL_MESSAGE } from './deal-moves.service';
import {
  addCollaborator,
  listCollaborators,
  personNames,
  removeCollaborator,
} from './deal-collaborators';
import { DealNotifier } from './deal-notifier.service';
import { dealSales } from './deal-sales';
import { automaticValue, valueQuote } from './deal-value';
import {
  DealProductsService,
  linesTotal,
  titleFromLines,
} from './deal-products.service';
import {
  BoardQueryInput,
  BoardSort,
  CreateDealInput,
  DealListQueryInput,
  DealListSort,
  StageColumnQueryInput,
  UpdateDealInput,
} from './inputs';

const DEFAULT_PER_STAGE = 25;
const MAX_PER_STAGE = 100;
const DEFAULT_LIST_PAGE = 50;
const MAX_LIST_PAGE = 100;

/** What narrows the board and the list alike. */
type DealFilters = Pick<
  BoardQueryInput,
  'storeId' | 'pipelineId' | 'whose' | 'source' | 'followUp' | 'q' | 'month'
> & { archived?: boolean };

// Orders that count as money the customer has spent with the store.
const SPENT_ORDER_STATUSES = [
  'paid',
  'awaiting_dispatch',
  'fulfilled',
  'partially_refunded',
];

const ownerName = sql<
  string | null
>`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`;

/** The fields a board card shows. */
// What the next follow-up says to do, for the card. Null when it was only
// given a date.
const nextStep = sql<string | null>`(
  SELECT nullif(trim(a.body), '') FROM ${dealActivities} AS a
  WHERE a.deal_id = ${deals.id} AND a.type = 'follow_up'
    AND a.done_at IS NULL AND a.cancelled_at IS NULL
  ORDER BY a.due_at LIMIT 1
)`;

const cardFields = {
  id: deals.id,
  stageId: deals.stageId,
  title: deals.title,
  valueMinor: deals.valueMinor,
  currency: deals.currency,
  customerId: deals.customerId,
  customerName: customers.displayName,
  ownerUserId: deals.ownerUserId,
  ownerName: ownerName.as('owner_name'),
  ownerEmail: sql<string | null>`${users.email}`.as('owner_email'),
  nextFollowUpAt: deals.nextFollowUpAt,
  nextStep: nextStep.as('next_step'),
  neededBy: deals.neededBy,
  stageEnteredAt: deals.stageEnteredAt,
  onHoldReason: deals.onHoldReason,
  source: deals.source,
  version: deals.version,
  createdAt: deals.createdAt,
};

/** Won, lost and archived columns: the latest to get there first. */
const closedOrder = sql`${deals.stageEnteredAt} DESC, ${deals.createdAt} DESC`;
const archivedOrder = sql`${deals.archivedAt} DESC, ${deals.createdAt} DESC`;

function orderFor(sort: BoardSort = 'next_follow_up'): SQL {
  switch (sort) {
    case 'value':
      return sql`${deals.valueMinor} DESC, ${deals.createdAt} DESC`;
    case 'newest':
      return sql`${deals.createdAt} DESC`;
    case 'needed_by':
      return sql`${deals.neededBy} ASC NULLS LAST, ${deals.createdAt} DESC`;
    default:
      return sql`${deals.nextFollowUpAt} ASC NULLS LAST, ${deals.createdAt} DESC`;
  }
}

/**
 * The list's order. Empty values sit at the end whichever way it runs, and
 * "in stage" runs by days in the stage, not by the date it arrived.
 */
function listOrderFor(
  sort: DealListSort = 'next_follow_up',
  dir?: 'asc' | 'desc',
) {
  const by = (column: SQL | typeof deals.valueMinor, natural: 'asc' | 'desc') =>
    sql`${column} ${sql.raw((dir ?? natural) === 'asc' ? 'ASC' : 'DESC')} NULLS LAST`;
  const then = sql`${deals.createdAt} DESC, ${deals.id} DESC`;

  switch (sort) {
    case 'customer':
      return sql`${by(sql`lower(${customers.displayName})`, 'asc')}, ${then}`;
    case 'stage':
      return sql`${by(sql`${pipelineStages.position}`, 'asc')}, ${deals.nextFollowUpAt} ASC NULLS LAST, ${then}`;
    case 'owner':
      return sql`${by(sql`lower(${ownerName})`, 'asc')}, ${then}`;
    case 'source':
      return sql`${by(sql`${deals.source}`, 'asc')}, ${then}`;
    case 'in_stage': {
      // Most days first unless asked otherwise: the earliest arrival.
      const days = dir ?? 'desc';
      return sql`${deals.stageEnteredAt} ${sql.raw(days === 'asc' ? 'DESC' : 'ASC')}, ${then}`;
    }
    case 'value':
      return sql`${by(deals.valueMinor, 'desc')}, ${then}`;
    case 'newest':
      return sql`${by(sql`${deals.createdAt}`, 'desc')}, ${deals.id} DESC`;
    case 'needed_by':
      return sql`${by(sql`${deals.neededBy}`, 'asc')}, ${then}`;
    default:
      return sql`${by(sql`${deals.nextFollowUpAt}`, 'asc')}, ${then}`;
  }
}

@Injectable()
export class DealsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly pipeline: PipelineService,
    private readonly customersService: AdminCustomersService,
    private readonly products: DealProductsService,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly notifier: DealNotifier,
  ) {}

  // ---------------- Board ----------------

  /**
   * The board for one pipeline of a store (its first when none is named):
   * its columns with counts and totals, the first page of cards in each,
   * and the figures. Everything respects the same filters, so the numbers
   * describe what's on screen.
   */
  async board(actor: DealActor, rawQuery: BoardQueryInput) {
    await this.access.assertStoreAccess(actor, rawQuery.storeId);
    const pipeline = await this.pipeline.resolvePipeline(
      actor.companyId,
      rawQuery.storeId,
      rawQuery.pipelineId,
    );
    if (!pipeline) {
      return { storeId: rawQuery.storeId, isSetUp: false as const };
    }
    const query = { ...rawQuery, pipelineId: pipeline.id };
    const stages = await this.pipeline.listStages(actor.companyId, pipeline.id);

    const live = stages.filter((s) => needsFollowUp(s.type));
    const closed = stages.filter((s) => !needsFollowUp(s.type));
    const shown = query.closed ? closed : live;
    const perStage = Math.min(
      query.perStage ?? DEFAULT_PER_STAGE,
      MAX_PER_STAGE,
    );
    const where = this.filters(actor, query);
    const archivedWhere = this.filters(actor, { ...query, archived: true });

    const [
      counts,
      closedCounts,
      cards,
      closedCards,
      archived,
      summary,
      currency,
      otherMonthsOpen,
    ] = await Promise.all([
      this.columnCounts(where, shown),
      this.columnCounts(where, closed),
      this.firstCards(where, shown, perStage, orderFor(query.sort)),
      this.firstCards(where, closed, perStage, closedOrder),
      this.archivedColumn(archivedWhere, perStage),
      this.summary(where, live, closed, !!query.month),
      this.storeCurrency(query.storeId),
      this.otherMonthsOpen(actor, query, live),
    ]);

    return {
      storeId: query.storeId,
      isSetUp: true as const,
      pipelineId: pipeline.id,
      currency,
      whose: this.whose(actor, query),
      canReadAll: this.access.canReadAll(actor),
      month: query.month ?? null,
      // Open and on-hold deals the month leaves out, under the same
      // filters: at the start of a month, most of the live work.
      otherMonthsOpen,
      summary,
      // Won and lost, as the board's last columns: the latest closed
      // first.
      closedStages: closed.map(({ id, name, type }) => {
        const c = closedCounts.get(id) ?? { count: 0, totalMinor: 0 };
        const stageCards = closedCards.filter((d) => d.stageId === id);
        return {
          id,
          name,
          type,
          count: c.count,
          totalMinor: c.totalMinor,
          deals: stageCards.map((d) => this.toCard(d)),
          hasMore: c.count > stageCards.length,
        };
      }),
      // Archived deals, whatever their stage, after those.
      archived,
      stages: shown.map((s) => {
        const c = counts.get(s.id) ?? { count: 0, totalMinor: 0 };
        const stageCards = cards.filter((d) => d.stageId === s.id);
        return {
          ...s,
          count: c.count,
          totalMinor: c.totalMinor,
          deals: stageCards.map((d) => this.toCard(d)),
          hasMore: c.count > stageCards.length,
        };
      }),
    };
  }

  /** The next page of one column, or of the archived one. */
  async column(actor: DealActor, query: StageColumnQueryInput) {
    await this.access.assertStoreAccess(actor, query.storeId);
    const limit = Math.min(query.limit ?? DEFAULT_PER_STAGE, MAX_PER_STAGE);
    const offset = Math.max(query.offset ?? 0, 0);

    let where: SQL;
    let order: SQL;
    if (query.archived) {
      const pipeline = await this.pipeline.resolvePipeline(
        actor.companyId,
        query.storeId,
        query.pipelineId,
      );
      if (!pipeline) return { deals: [], hasMore: false };
      where = this.filters(actor, {
        ...query,
        pipelineId: pipeline.id,
        archived: true,
      });
      order = archivedOrder;
    } else {
      const [stage] = await this.db
        .select({ type: pipelineStages.type })
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.id, query.stageId!),
            eq(pipelineStages.storeId, query.storeId),
          ),
        )
        .limit(1)
        .execute();
      if (!stage) return { deals: [], hasMore: false };
      where = and(
        this.filters(actor, query),
        eq(deals.stageId, query.stageId!),
      )!;
      order = needsFollowUp(stage.type) ? orderFor(query.sort) : closedOrder;
    }

    const rows = await this.db
      .select(cardFields)
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .leftJoin(users, eq(users.id, deals.ownerUserId))
      .where(where)
      .orderBy(order)
      .limit(limit + 1)
      .offset(offset)
      .execute();

    return {
      deals: rows.slice(0, limit).map((d) => this.toCard(d)),
      hasMore: rows.length > limit,
    };
  }

  /**
   * Every deal that matches, across stages, a page at a time: the live
   * ones by default, the won and lost with `closed`, one stage of any
   * kind with `stageId`, or what's been archived. Asked for by follow-up,
   * the won ones too: one someone set there is due whatever the stage.
   */
  async list(actor: DealActor, query: DealListQueryInput) {
    await this.access.assertStoreAccess(actor, query.storeId);
    const limit = Math.min(query.limit ?? DEFAULT_LIST_PAGE, MAX_LIST_PAGE);
    const offset = Math.max(query.offset ?? 0, 0);

    const pipeline = await this.pipeline.resolvePipeline(
      actor.companyId,
      query.storeId,
      query.pipelineId,
    );
    if (!pipeline) return { deals: [], total: 0, hasMore: false };
    const stages = await this.pipeline.listStages(actor.companyId, pipeline.id);
    const stageIds = query.stageId
      ? stages.filter((s) => s.id === query.stageId).map((s) => s.id)
      : query.archived || (query.followUp && query.closed === undefined)
        ? stages.map((s) => s.id)
        : stages
            .filter((s) => needsFollowUp(s.type) === !query.closed)
            .map((s) => s.id);
    if (!stageIds.length) return { deals: [], total: 0, hasMore: false };

    const where = and(
      this.filters(actor, { ...query, pipelineId: pipeline.id }),
      inArray(deals.stageId, stageIds),
    );
    const [rows, [counted]] = await Promise.all([
      this.db
        .select(cardFields)
        .from(deals)
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .leftJoin(users, eq(users.id, deals.ownerUserId))
        .where(where)
        .orderBy(listOrderFor(query.sort, query.dir))
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(deals)
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .where(where)
        .execute(),
    ]);

    const total = Number(counted?.total ?? 0);
    return {
      deals: rows.map((d) => this.toCard(d)),
      total,
      hasMore: offset + rows.length < total,
    };
  }

  private whose(actor: DealActor, query: Pick<BoardQueryInput, 'whose'>) {
    // Without deals.read_all the scope already narrows to their own deals;
    // "everyone" would only be a label that lies.
    if (!this.access.canReadAll(actor)) return 'mine' as const;
    return query.whose ?? 'everyone';
  }

  private filters(actor: DealActor, query: DealFilters): SQL {
    const clauses: SQL[] = [
      this.access.scope(actor),
      eq(deals.storeId, query.storeId),
      query.archived ? isNotNull(deals.archivedAt) : isNull(deals.archivedAt),
    ];
    if (query.pipelineId) clauses.push(eq(deals.pipelineId, query.pipelineId));
    // Mine is what you own and what you've been added to.
    if (this.whose(actor, query) === 'mine') {
      clauses.push(or(eq(deals.ownerUserId, actor.id), onDeal(actor.id))!);
    }
    if (query.source) clauses.push(eq(deals.source, query.source));
    if (query.month) {
      clauses.push(
        gte(deals.createdAt, lagosMonthStart(query.month)),
        lt(deals.createdAt, lagosMonthStart(nextMonth(query.month))),
      );
    }

    const q = query.q?.trim();
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      clauses.push(
        or(ilike(deals.title, like), ilike(customers.displayName, like))!,
      );
    }

    if (query.followUp) {
      const today = lagosToday();
      const start = lagosDayStart(today);
      const end = lagosDayStart(addDays(today, 1));
      if (query.followUp === 'due') {
        clauses.push(lt(deals.nextFollowUpAt, end));
      } else if (query.followUp === 'overdue') {
        clauses.push(lt(deals.nextFollowUpAt, start));
      } else if (query.followUp === 'today') {
        clauses.push(
          gte(deals.nextFollowUpAt, start),
          lt(deals.nextFollowUpAt, end),
        );
      } else {
        clauses.push(gte(deals.nextFollowUpAt, end));
      }
    }
    return and(...clauses)!;
  }

  private async columnCounts(where: SQL, stages: StageRow[]) {
    const out = new Map<string, { count: number; totalMinor: number }>();
    if (!stages.length) return out;
    const rows = await this.db
      .select({
        stageId: deals.stageId,
        count: sql<number>`count(*)::int`,
        totalMinor: sql<string>`coalesce(sum(${deals.valueMinor}), 0)`,
      })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .where(
        and(
          where,
          inArray(
            deals.stageId,
            stages.map((s) => s.id),
          ),
        ),
      )
      .groupBy(deals.stageId)
      .execute();
    for (const r of rows) {
      out.set(r.stageId, {
        count: Number(r.count),
        totalMinor: Number(r.totalMinor),
      });
    }
    return out;
  }

  /** The first N cards of every column in one query, ranked per stage. */
  private async firstCards(
    where: SQL,
    stages: StageRow[],
    perStage: number,
    order: SQL,
  ) {
    if (!stages.length) return [];
    const ranked = this.db
      .select({
        ...cardFields,
        rank: sql<number>`row_number() over (partition by ${deals.stageId} order by ${order})`.as(
          'rank',
        ),
      })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .leftJoin(users, eq(users.id, deals.ownerUserId))
      .where(
        and(
          where,
          inArray(
            deals.stageId,
            stages.map((s) => s.id),
          ),
        ),
      )
      .as('ranked');

    return this.db
      .select()
      .from(ranked)
      .where(lte(ranked.rank, perStage))
      .orderBy(asc(ranked.rank))
      .execute();
  }

  /** The archived column: its count and total, and its first page. */
  private async archivedColumn(where: SQL, perStage: number) {
    const [[counted], rows] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          totalMinor: sql<string>`coalesce(sum(${deals.valueMinor}), 0)`,
        })
        .from(deals)
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .where(where)
        .execute(),
      this.db
        .select(cardFields)
        .from(deals)
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .leftJoin(users, eq(users.id, deals.ownerUserId))
        .where(where)
        .orderBy(archivedOrder)
        .limit(perStage)
        .execute(),
    ]);
    const count = Number(counted?.count ?? 0);
    return {
      count,
      totalMinor: Number(counted?.totalMinor ?? 0),
      deals: rows.map((d) => this.toCard(d)),
      hasMore: count > rows.length,
    };
  }

  /** Live deals opened outside the month asked for, or 0 without one. */
  private async otherMonthsOpen(
    actor: DealActor,
    query: BoardQueryInput,
    live: StageRow[],
  ) {
    if (!query.month || !live.length) return 0;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .where(
        and(
          this.filters(actor, { ...query, month: undefined }),
          inArray(
            deals.stageId,
            live.map((s) => s.id),
          ),
          or(
            lt(deals.createdAt, lagosMonthStart(query.month)),
            gte(deals.createdAt, lagosMonthStart(nextMonth(query.month))),
          ),
        ),
      )
      .execute();
    return Number(row?.n ?? 0);
  }

  /**
   * The footer's figures. For a month, they describe that month's deals:
   * how many came in, and what they're worth now, won included. Without
   * one, "won" is this calendar month's.
   */
  private async summary(
    where: SQL,
    live: StageRow[],
    closed: StageRow[],
    forMonth: boolean,
  ) {
    const today = lagosToday();
    const start = lagosDayStart(today).toISOString();
    const end = lagosDayStart(addDays(today, 1)).toISOString();
    const monthStart = lagosDayStart(`${today.slice(0, 7)}-01`).toISOString();

    const [open] = live.length
      ? await this.db
          .select({
            count: sql<number>`count(*)::int`,
            totalMinor: sql<string>`coalesce(sum(${deals.valueMinor}), 0)`,
            weightedMinor: sql<string>`coalesce(round(sum(${deals.valueMinor} * ${pipelineStages.winProbability} / 100.0)), 0)`,
          })
          .from(deals)
          .innerJoin(customers, eq(customers.id, deals.customerId))
          .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
          .where(
            and(
              where,
              inArray(
                deals.stageId,
                live.map((s) => s.id),
              ),
            ),
          )
          .execute()
      : [];

    // Whatever the stage: someone can still set a follow-up on a won deal.
    const [due] = await this.db
      .select({
        today: sql<number>`(count(*) filter (where ${deals.nextFollowUpAt} >= ${start}::timestamptz))::int`,
        overdue: sql<number>`(count(*) filter (where ${deals.nextFollowUpAt} < ${start}::timestamptz))::int`,
      })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .where(and(where, sql`${deals.nextFollowUpAt} < ${end}::timestamptz`))
      .execute();

    const wonStageIds = closed.filter((s) => s.type === 'won').map((s) => s.id);
    const [won] = wonStageIds.length
      ? await this.db
          .select({
            count: sql<number>`count(*)::int`,
            totalMinor: sql<string>`coalesce(sum(${deals.valueMinor}), 0)`,
          })
          .from(deals)
          .innerJoin(customers, eq(customers.id, deals.customerId))
          .where(
            and(
              where,
              inArray(deals.stageId, wonStageIds),
              forMonth
                ? undefined
                : sql`${deals.wonAt} >= ${monthStart}::timestamptz`,
            ),
          )
          .execute()
      : [];

    const [opened] = forMonth
      ? await this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(deals)
          .innerJoin(customers, eq(customers.id, deals.customerId))
          .where(where)
          .execute()
      : [];

    return {
      openedCount: forMonth ? Number(opened?.count ?? 0) : null,
      openCount: Number(open?.count ?? 0),
      openTotalMinor: Number(open?.totalMinor ?? 0),
      weightedMinor: Number(open?.weightedMinor ?? 0),
      dueToday: Number(due?.today ?? 0),
      overdue: Number(due?.overdue ?? 0),
      wonThisMonthCount: Number(won?.count ?? 0),
      wonThisMonthMinor: Number(won?.totalMinor ?? 0),
    };
  }

  private toCard(d: {
    id: string;
    stageId: string;
    title: string;
    valueMinor: number;
    currency: string;
    customerId: string;
    customerName: string;
    ownerUserId: string | null;
    ownerName: string | null;
    ownerEmail: string | null;
    nextFollowUpAt: Date | null;
    nextStep: string | null;
    neededBy: string | null;
    stageEnteredAt: Date;
    onHoldReason: string | null;
    source: string;
    version: number;
    createdAt: Date;
  }) {
    return {
      id: d.id,
      stageId: d.stageId,
      title: d.title,
      valueMinor: Number(d.valueMinor),
      currency: d.currency,
      customer: { id: d.customerId, name: d.customerName },
      owner: d.ownerUserId
        ? { id: d.ownerUserId, name: d.ownerName ?? d.ownerEmail ?? '' }
        : null,
      nextFollowUpAt: d.nextFollowUpAt,
      nextStep: d.nextStep,
      neededBy: d.neededBy,
      stageEnteredAt: d.stageEnteredAt,
      onHoldReason: d.onHoldReason,
      source: d.source,
      version: d.version,
    };
  }

  private async storeCurrency(storeId: string) {
    const [store] = await this.db
      .select({ currency: stores.defaultCurrency })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1)
      .execute();
    return store?.currency ?? 'NGN';
  }

  // ---------------- One deal ----------------

  async getDetail(actor: DealActor, dealId: string) {
    const deal = await this.access.getVisibleDeal(actor, dealId);

    const [
      stages,
      owner,
      customer,
      nextFollowUp,
      stats,
      lines,
      people,
      sales,
      fromQuote,
    ] = await Promise.all([
      this.pipeline.listStages(actor.companyId, deal.pipelineId),
      deal.ownerUserId ? this.userSummary(deal.ownerUserId) : null,
      this.db
        .select({
          id: customers.id,
          displayName: customers.displayName,
          companyName: customers.companyName,
          phone: customers.phone,
          email: customers.billingEmail,
          isActive: customers.isActive,
        })
        .from(customers)
        .where(eq(customers.id, deal.customerId))
        .limit(1)
        .execute()
        .then((r) => r[0] ?? null),
      this.db
        .select({
          id: dealActivities.id,
          body: dealActivities.body,
          dueAt: dealActivities.dueAt,
          assignedToUserId: dealActivities.assignedToUserId,
          assigneeName: ownerName,
        })
        .from(dealActivities)
        .leftJoin(users, eq(users.id, dealActivities.assignedToUserId))
        .where(
          and(
            eq(dealActivities.dealId, deal.id),
            eq(dealActivities.type, 'follow_up'),
            isNull(dealActivities.doneAt),
            isNull(dealActivities.cancelledAt),
          ),
        )
        .orderBy(asc(dealActivities.dueAt))
        .limit(1)
        .execute()
        .then((r) => r[0] ?? null),
      this.customerStats(actor.companyId, deal.customerId, deal.storeId),
      this.products.listForDeal(deal.id, deal.storeId),
      listCollaborators(this.db, deal.id),
      dealSales(this.db, deal.companyId, deal.id),
      valueQuote(this.db, deal.id),
    ]);

    // A closed deal can sit in a stage archived since; the stage bar
    // still needs its name.
    let stage: Pick<StageRow, 'id' | 'name' | 'type'> | undefined = stages.find(
      (s) => s.id === deal.stageId,
    );
    if (!stage) {
      const [archived] = await this.db
        .select({
          id: pipelineStages.id,
          name: pipelineStages.name,
          type: pipelineStages.type,
        })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, deal.stageId))
        .limit(1)
        .execute();
      stage = archived;
    }

    return {
      deal: {
        id: deal.id,
        storeId: deal.storeId,
        pipelineId: deal.pipelineId,
        title: deal.title,
        productInterest: deal.productInterest,
        valueMinor: Number(deal.valueMinor),
        valueFollowsProducts: deal.valueFollowsProducts,
        // The quote the value follows (or would, if it was typed): its
        // total has the tax, discount and shipping in.
        valueQuote: fromQuote,
        currency: deal.currency,
        source: deal.source,
        neededBy: deal.neededBy,
        nextFollowUpAt: deal.nextFollowUpAt,
        stageId: deal.stageId,
        stageEnteredAt: deal.stageEnteredAt,
        onHoldReason: deal.onHoldReason,
        lostReason: deal.lostReason,
        lostNote: deal.lostNote,
        wonAt: deal.wonAt,
        lostAt: deal.lostAt,
        archivedAt: deal.archivedAt,
        createdAt: deal.createdAt,
        version: deal.version,
        owner,
      },
      // Everyone else on the deal, in the order they were added.
      collaborators: people,
      // Its quotes, and the order and invoices they became.
      sales,
      stage: stage ?? null,
      stages,
      products: lines,
      customer,
      customerStats: stats,
      nextFollowUp: nextFollowUp
        ? {
            id: nextFollowUp.id,
            body: nextFollowUp.body,
            dueAt: nextFollowUp.dueAt,
            assignee: nextFollowUp.assignedToUserId
              ? {
                  id: nextFollowUp.assignedToUserId,
                  name: nextFollowUp.assigneeName ?? '',
                }
              : null,
          }
        : null,
      can: {
        update: actor.permissions.includes('deals.update'),
        changeOwner: this.access.canReadAll(actor),
        managePeople:
          !deal.archivedAt && this.access.canManagePeople(actor, deal),
      },
    };
  }

  /**
   * What the customer has already bought: the part of a deal page a
   * standalone CRM can't show. All amounts in minor units; order totals
   * are stored in naira and converted here.
   */
  async customerStats(companyId: string, customerId: string, storeId: string) {
    const [ordersAgg, unpaid, recentOrders, openInvoices, currency] =
      await Promise.all([
        this.db
          .select({
            count: sql<number>`(count(*) filter (where ${orders.status} not in ('draft', 'cancelled')))::int`,
            spentMinor: sql<string>`coalesce(round(sum(${orders.total}) filter (where ${inArray(orders.status, SPENT_ORDER_STATUSES)}) * 100), 0)`,
            lastOrderAt: sql<Date | null>`max(${orders.createdAt}) filter (where ${orders.status} not in ('draft', 'cancelled'))`,
          })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.customerId, customerId),
            ),
          )
          .execute()
          .then((r) => r[0]),
        this.db
          .select({
            balanceMinor: sql<string>`coalesce(sum(${invoices.balanceMinor}), 0)`,
          })
          .from(invoices)
          .where(this.openInvoiceWhere(companyId, customerId))
          .execute()
          .then((r) => r[0]),
        this.db
          .select({
            id: orders.id,
            orderNumber: orders.orderNumber,
            total: orders.total,
            status: orders.status,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.customerId, customerId),
              sql`${orders.status} not in ('draft', 'cancelled')`,
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(3)
          .execute(),
        this.db
          .select({
            id: invoices.id,
            number: invoices.number,
            totalMinor: invoices.totalMinor,
            balanceMinor: invoices.balanceMinor,
            status: invoices.status,
            issuedAt: invoices.issuedAt,
          })
          .from(invoices)
          .where(this.openInvoiceWhere(companyId, customerId))
          .orderBy(desc(invoices.issuedAt))
          .limit(3)
          .execute(),
        this.storeCurrency(storeId),
      ]);

    return {
      currency,
      ordersCount: Number(ordersAgg?.count ?? 0),
      spentMinor: Number(ordersAgg?.spentMinor ?? 0),
      lastOrderAt: ordersAgg?.lastOrderAt ?? null,
      unpaidMinor: Number(unpaid?.balanceMinor ?? 0),
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        totalMinor: Math.round(Number(o.total) * 100),
        status: o.status,
        createdAt: o.createdAt,
      })),
      openInvoices: openInvoices.map((i) => ({
        ...i,
        totalMinor: Number(i.totalMinor),
        balanceMinor: Number(i.balanceMinor),
      })),
    };
  }

  private openInvoiceWhere(companyId: string, customerId: string) {
    return and(
      eq(invoices.companyId, companyId),
      eq(invoices.customerId, customerId),
      eq(invoices.type, 'invoice'),
      inArray(invoices.status, ['issued', 'partially_paid']),
      sql`${invoices.balanceMinor} > 0`,
    );
  }

  private async userSummary(userId: string) {
    const [row] = await this.db
      .select({ id: users.id, name: ownerName, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();
    return row ? { id: row.id, name: row.name ?? row.email } : null;
  }

  // ---------------- Quick-add ----------------

  /**
   * A new deal from the quick-add: who, what they want, where it starts.
   * The customer is found by phone, then email, or created — never
   * overwritten — and the deal opens with its first follow-up.
   */
  async create(
    actor: DealActor,
    input: CreateDealInput,
    user?: User,
    ip?: string,
  ) {
    await this.access.assertStoreAccess(actor, input.storeId);
    const typedValue =
      input.valueMinor === undefined || input.valueMinor === null
        ? null
        : this.cleanValue(input.valueMinor);
    if (input.neededBy && !isDay(input.neededBy)) {
      throw new BadRequestException('The needed-by date is not a valid date');
    }
    const openedAt = this.openedAt(input.openedOn);

    // A named stage decides the pipeline; otherwise the one named, or the
    // store's first.
    const named = input.stageId
      ? await this.pipeline.getStage(actor, input.stageId)
      : null;
    if (named && named.storeId !== input.storeId) {
      throw new BadRequestException("That stage isn't in this store");
    }
    const pipeline = await this.pipeline.resolvePipeline(
      actor.companyId,
      input.storeId,
      named?.pipelineId ?? input.pipelineId,
    );
    if (!pipeline) {
      throw new BadRequestException('Set up the pipeline for this store first');
    }
    const stages = await this.pipeline.listStages(actor.companyId, pipeline.id);
    const stage = input.stageId
      ? stages.find((s) => s.id === input.stageId)
      : stages.find((s) => s.type === 'open');
    if (!stage)
      throw new BadRequestException("That stage isn't in this pipeline");
    if (stage.type !== 'open') {
      throw new BadRequestException('A new deal starts in an open stage');
    }

    const ownerUserId = input.ownerUserId ?? actor.id;
    if (ownerUserId !== actor.id && !this.access.canReadAll(actor)) {
      throw new ForbiddenException('You can only add deals for yourself');
    }
    await this.access.assertAssignable(
      actor.companyId,
      input.storeId,
      ownerUserId,
    );

    const decision = decideFollowUp({
      stage,
      today: lagosToday(),
      given: input.nextFollowUpOn,
      neededBy: input.neededBy ?? null,
    });
    if (decision.kind === 'required') {
      throw new BadRequestException('Pick a date for the first follow-up');
    }

    const currency = await this.storeCurrency(input.storeId);

    const { dealId, createdCustomer, title } = await this.db.transaction(
      async (tx) => {
        const customer = await this.resolveCustomer(tx, actor.companyId, input);
        const lines = await this.products.buildLines(
          tx,
          actor.companyId,
          input.storeId,
          input.products ?? [],
        );
        // Named after what's in it when nobody typed a name; valued at
        // the products' total, and kept in step with them, unless a value
        // was typed. That holds with no products yet: the value starts at
        // nothing and moves with the first ones added.
        const title = this.cleanTitle(
          input.title?.trim() || titleFromLines(lines) || '',
        );
        const followsProducts = typedValue === null;
        const valueMinor = followsProducts
          ? linesTotal(lines)
          : (typedValue ?? 0);

        const [deal] = await tx
          .insert(deals)
          .values({
            companyId: actor.companyId,
            storeId: input.storeId,
            customerId: customer.id,
            pipelineId: pipeline.id,
            stageId: stage.id,
            title,
            productInterest: input.productInterest?.trim() || null,
            valueMinor,
            valueFollowsProducts: followsProducts,
            currency,
            ownerUserId,
            source: input.source ?? 'other',
            neededBy: input.neededBy ?? null,
            createdByUserId: actor.id,
            createdAt: openedAt,
          })
          .returning({ id: deals.id })
          .execute();
        await this.products.insertLines(tx, actor.companyId, deal.id, lines);

        await tx
          .insert(dealActivities)
          .values({
            companyId: actor.companyId,
            dealId: deal.id,
            type: 'created',
            occurredAt: openedAt,
            createdByUserId: actor.id,
            meta: {
              source: input.source ?? 'other',
              stageId: stage.id,
              stageName: stage.name,
            },
          })
          .execute();

        if (decision.kind === 'date') {
          await createFollowUp(tx, {
            companyId: actor.companyId,
            dealId: deal.id,
            day: decision.day,
            assignedToUserId: ownerUserId,
            createdByUserId: actor.id,
          });
        }
        await syncNextFollowUp(tx, deal.id);
        return {
          dealId: deal.id as string,
          createdCustomer: customer.created,
          title,
        };
      },
    );

    // The customer was written inside the transaction; the cached
    // customer lists only learn of it once the company version moves.
    if (createdCustomer) await this.cache.bumpCompanyVersion(actor.companyId);
    if (ownerUserId !== actor.id) {
      await this.notifier.handedOver(actor, [dealId], ownerUserId);
    }

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: `Added the deal ${title}`,
        changes: { companyId: actor.companyId, dealId, ...input },
      });
    }

    return this.getDetail(actor, dealId);
  }

  /**
   * When a deal came in: now, or midday on an earlier day it's being
   * added for. Never in the future: a month's figures would count it
   * before it happened.
   */
  private openedAt(openedOn?: string | null): Date {
    if (!openedOn || openedOn === lagosToday()) return new Date();
    if (!isDay(openedOn)) {
      throw new BadRequestException('The opened date is not a valid date');
    }
    if (openedOn > lagosToday()) {
      throw new BadRequestException("A deal can't be opened on a later day");
    }
    return new Date(`${openedOn}T12:00:00+01:00`);
  }

  /**
   * The deal's customer: the one picked, else found by phone, then
   * email, or created. An existing customer's details are never
   * changed. Website leads come through here too, with no one signed in.
   */
  async resolveCustomer(
    tx: TxOrDb,
    companyId: string,
    input: Pick<CreateDealInput, 'storeId' | 'customerId' | 'customer'>,
  ): Promise<{ id: string; created: boolean }> {
    if (input.customerId) {
      const [row] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.id, input.customerId),
            eq(customers.companyId, companyId),
            or(eq(customers.storeId, input.storeId), isNull(customers.storeId)),
          ),
        )
        .limit(1)
        .execute();
      if (!row) throw new NotFoundException('Customer not found');
      return { id: row.id, created: false };
    }

    const name = input.customer?.name?.trim();
    if (!name) throw new BadRequestException("Add the customer's name");
    const email = input.customer?.email?.trim().toLowerCase() || null;
    const phone = input.customer?.phone?.trim() || null;

    if (phone) {
      if (!parsePhoneNumberFromString(phone, 'NG')?.isPossible()) {
        throw new BadRequestException("That phone number doesn't look right");
      }
      return this.customersService.findOrCreateForGuestCheckout(
        tx,
        companyId,
        input.storeId,
        { name, phone, email },
      );
    }

    if (email) {
      const [existing] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            eq(customers.storeId, input.storeId),
            sql`lower(${customers.billingEmail}) = ${email}`,
          ),
        )
        .limit(1)
        .execute();
      if (existing) return { id: existing.id, created: false };
    }

    const [firstName, ...rest] = name.split(/\s+/);
    const [created] = await tx
      .insert(customers)
      .values({
        companyId: companyId,
        storeId: input.storeId,
        displayName: name,
        type: 'individual',
        firstName: firstName || name,
        lastName: rest.length ? rest.join(' ') : null,
        billingEmail: email,
        phone: null,
        marketingOptIn: false,
        isActive: true,
      })
      .returning({ id: customers.id })
      .execute();
    return { id: created.id, created: true };
  }

  /**
   * The quick-add's "is this someone we know?" as the number is typed:
   * the customer, what they've bought, and any deal already open with
   * them, so nobody opens a second one.
   */
  async matchCustomer(actor: DealActor, storeId: string, phone: string) {
    await this.access.assertStoreAccess(actor, storeId);
    if ((phone ?? '').replace(/\D/g, '').length < 7) return { customer: null };

    const { matchDigits } = normalizeGuestPhone(phone);
    const [customer] = await this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        phone: customers.phone,
      })
      .from(customers)
      .where(
        and(
          eq(customers.companyId, actor.companyId),
          eq(customers.storeId, storeId),
          eq(customers.isActive, true),
          inArray(
            sql`regexp_replace(${customers.phone}, '[^0-9]', '', 'g')`,
            matchDigits,
          ),
        ),
      )
      .orderBy(asc(customers.createdAt))
      .limit(1)
      .execute();
    if (!customer) return { customer: null };

    const [stats, openDeal] = await Promise.all([
      this.customerStats(actor.companyId, customer.id, storeId),
      this.db
        .select({
          id: deals.id,
          title: deals.title,
          stageName: pipelineStages.name,
        })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(
          and(
            this.access.scope(actor),
            eq(deals.customerId, customer.id),
            isNull(deals.archivedAt),
            inArray(pipelineStages.type, ['open', 'on_hold']),
          ),
        )
        .orderBy(desc(deals.createdAt))
        .limit(1)
        .execute()
        .then((r) => r[0] ?? null),
    ]);

    return {
      customer,
      stats: {
        ordersCount: stats.ordersCount,
        spentMinor: stats.spentMinor,
        lastOrderAt: stats.lastOrderAt,
        currency: stats.currency,
      },
      openDeal,
    };
  }

  /** People a deal can be given to: they work in the store and can see deals. */
  async assignableUsers(actor: DealActor, storeId: string) {
    await this.access.assertStoreAccess(actor, storeId);
    const rows = await this.access
      .assignableQuery(actor.companyId, storeId)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      name: r.name ?? r.email,
      email: r.email,
      avatar: r.avatar,
      isYou: r.id === actor.id,
    }));
  }

  // ---------------- Edits ----------------

  /**
   * Saves the deal's details. Every changed field leaves a line on the
   * timeline, and an edit made against an older version is refused.
   */
  async update(
    actor: DealActor,
    dealId: string,
    input: UpdateDealInput,
    user?: User,
    ip?: string,
  ) {
    const changes = await this.applyUpdate(actor, dealId, input, user, ip);
    const owner = changes.find((c) => c.field === 'ownerUserId');
    if (owner?.to) {
      await this.notifier.handedOver(actor, [dealId], String(owner.to));
    }
    return this.getDetail(actor, dealId);
  }

  /** The edit itself, for callers (bulk) that don't need the deal back. */
  async applyUpdate(
    actor: DealActor,
    dealId: string,
    input: UpdateDealInput,
    user?: User,
    ip?: string,
  ) {
    const changes = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (deal.archivedAt) {
        throw new BadRequestException('Restore this deal to change it');
      }
      if (input.version !== deal.version) {
        throw new ConflictException(STALE_DEAL_MESSAGE);
      }

      const next: Partial<typeof deals.$inferInsert> = {};
      if (input.title !== undefined) next.title = this.cleanTitle(input.title);
      if (input.productInterest !== undefined) {
        next.productInterest = input.productInterest?.trim() || null;
      }
      if (input.valueMinor !== undefined) {
        // A typed value is the deal's value from now on, whatever the
        // products add up to.
        next.valueMinor = this.cleanValue(input.valueMinor);
        next.valueFollowsProducts = false;
      } else if (input.valueFollowsProducts) {
        // Back on the automatic figure: the quote's total, else the
        // products'.
        next.valueMinor = await automaticValue(tx, deal.id);
        next.valueFollowsProducts = true;
      }
      if (input.source !== undefined) next.source = input.source;
      if (input.neededBy !== undefined) {
        if (input.neededBy !== null && !isDay(input.neededBy)) {
          throw new BadRequestException(
            'The needed-by date is not a valid date',
          );
        }
        next.neededBy = input.neededBy;
      }
      if (
        input.ownerUserId !== undefined &&
        input.ownerUserId !== deal.ownerUserId
      ) {
        if (!this.access.canReadAll(actor)) {
          throw new ForbiddenException(
            'Only someone who sees every deal can hand one over',
          );
        }
        if (input.ownerUserId) {
          await this.access.assertAssignable(
            actor.companyId,
            deal.storeId,
            input.ownerUserId,
          );
        }
        next.ownerUserId = input.ownerUserId;
      }

      const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
        (k) => String(next[k] ?? '') !== String((deal as any)[k] ?? ''),
      );
      if (!changed.length) return [];

      const now = new Date();
      await tx
        .update(deals)
        .set({ ...next, version: deal.version + 1, updatedAt: now })
        .where(eq(deals.id, deal.id))
        .execute();

      // A hand-over keeps the previous owner on the deal, so they can
      // still see what they started; the new owner isn't also listed as
      // a collaborator.
      let ownerNames = new Map<string, string>();
      if (changed.includes('ownerUserId')) {
        if (deal.ownerUserId) {
          await addCollaborator(tx, {
            dealId: deal.id,
            userId: deal.ownerUserId,
            addedByUserId: actor.id,
          });
        }
        if (next.ownerUserId) {
          await removeCollaborator(tx, deal.id, next.ownerUserId);
        }
        ownerNames = await personNames(tx, [
          deal.ownerUserId,
          next.ownerUserId,
        ]);
      }

      // The new owner takes over the follow-ups the old one held.
      if (changed.includes('ownerUserId') && deal.ownerUserId) {
        await tx
          .update(dealActivities)
          .set({ assignedToUserId: next.ownerUserId ?? null, updatedAt: now })
          .where(
            and(
              eq(dealActivities.dealId, deal.id),
              eq(dealActivities.type, 'follow_up'),
              eq(dealActivities.assignedToUserId, deal.ownerUserId),
              isNull(dealActivities.doneAt),
              isNull(dealActivities.cancelledAt),
            ),
          )
          .execute();
      }

      const logged = changed.filter((f) => f !== 'valueFollowsProducts');
      if (logged.length)
        await tx
          .insert(dealActivities)
          .values(
            logged.map((field) => ({
              companyId: deal.companyId,
              dealId: deal.id,
              type: 'field_change' as const,
              occurredAt: now,
              createdByUserId: actor.id,
              meta: {
                field,
                from: (deal as any)[field] ?? null,
                to: next[field] ?? null,
                // Names as they were, for "handed this deal to Funmi".
                ...(field === 'ownerUserId'
                  ? {
                      fromName: ownerNames.get(deal.ownerUserId ?? '') ?? null,
                      toName: ownerNames.get(next.ownerUserId ?? '') ?? null,
                    }
                  : {}),
              },
            })),
          )
          .execute();

      return logged.map((field) => ({
        field,
        from: (deal as any)[field] ?? null,
        to: next[field] ?? null,
      }));
    });

    if (changes.length && user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated a deal',
        changes: { companyId: actor.companyId, dealId, changes },
      });
    }
    return changes;
  }

  /**
   * Takes a deal off the board without calling it won or lost. Its open
   * follow-ups close with it, so nobody is reminded about it.
   */
  async archive(
    actor: DealActor,
    dealId: string,
    version: number | undefined,
    user?: User,
    ip?: string,
  ) {
    await this.applyArchive(actor, dealId, version, user, ip);
    return this.getDetail(actor, dealId);
  }

  async applyArchive(
    actor: DealActor,
    dealId: string,
    version: number | undefined,
    user?: User,
    ip?: string,
  ) {
    await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (deal.archivedAt) return;
      if (version !== undefined && version !== deal.version) {
        throw new ConflictException(STALE_DEAL_MESSAGE);
      }
      const now = new Date();
      await cancelOpenFollowUps(tx, deal, now, 'all');
      await tx
        .update(deals)
        .set({ archivedAt: now, version: deal.version + 1, updatedAt: now })
        .where(eq(deals.id, deal.id))
        .execute();
      await syncNextFollowUp(tx, deal.id);
      await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: 'field_change',
          occurredAt: now,
          createdByUserId: actor.id,
          meta: { field: 'archivedAt', from: null, to: now.toISOString() },
        })
        .execute();
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Archived a deal',
        changes: { companyId: actor.companyId, dealId },
      });
    }
  }

  /** Back onto the board, with a next follow-up if its stage needs one. */
  async restore(
    actor: DealActor,
    dealId: string,
    nextFollowUpOn: string | null | undefined,
    user?: User,
    ip?: string,
  ) {
    await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (!deal.archivedAt) return;

      const [stage] = await tx
        .select()
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.id, deal.stageId),
            isNull(pipelineStages.archivedAt),
          ),
        )
        .limit(1)
        .execute();
      if (!stage) {
        throw new BadRequestException(
          "This deal's stage was removed. Move it to another stage instead.",
        );
      }

      const decision = decideFollowUp({
        stage,
        today: lagosToday(),
        given: nextFollowUpOn,
        onHoldReason: deal.onHoldReason,
        neededBy: deal.neededBy,
      });
      if (decision.kind === 'required') {
        throw new BadRequestException('Pick a date for the next follow-up');
      }

      const now = new Date();
      await tx
        .update(deals)
        .set({ archivedAt: null, version: deal.version + 1, updatedAt: now })
        .where(eq(deals.id, deal.id))
        .execute();
      if (decision.kind === 'date') {
        await createFollowUp(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          day: decision.day,
          assignedToUserId: deal.ownerUserId,
          createdByUserId: actor.id,
        });
      }
      await syncNextFollowUp(tx, deal.id);
      await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: 'field_change',
          occurredAt: now,
          createdByUserId: actor.id,
          meta: {
            field: 'archivedAt',
            from: deal.archivedAt.toISOString(),
            to: null,
          },
        })
        .execute();
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Restored an archived deal',
        changes: { companyId: actor.companyId, dealId },
      });
    }
    return this.getDetail(actor, dealId);
  }

  private cleanTitle(raw: string) {
    const title = (raw ?? '').trim().replace(/\s+/g, ' ');
    if (!title) throw new BadRequestException('Say what the deal is for');
    if (title.length > 160) {
      throw new BadRequestException('Keep it under 160 characters');
    }
    return title;
  }

  private cleanValue(value: number) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new BadRequestException('The value must be zero or more');
    }
    return value;
  }
}
