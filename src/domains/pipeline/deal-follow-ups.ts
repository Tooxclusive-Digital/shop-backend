import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { dealActivities, deals } from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';
import {
  addDays,
  decideFollowUp,
  lagosDayStart,
  lagosToday,
  needsFollowUp,
  type StageForFollowUp,
} from './follow-up-rules';

/** The next follow-up when the stage has no default of its own. */
const TICKED_OFF_NEXT_DAYS = 7;

/**
 * Follow-ups are timeline rows; deals.next_follow_up_at mirrors the
 * earliest open one. Everything that opens, closes or moves a follow-up
 * goes through here and ends with syncNextFollowUp, inside the caller's
 * transaction, so the two can never disagree.
 */

const isOpenFollowUp = and(
  eq(dealActivities.type, 'follow_up'),
  isNull(dealActivities.doneAt),
  isNull(dealActivities.cancelledAt),
);

export async function openFollowUps(tx: TxOrDb, dealId: string) {
  return tx
    .select()
    .from(dealActivities)
    .where(and(eq(dealActivities.dealId, dealId), isOpenFollowUp))
    .orderBy(asc(dealActivities.dueAt))
    .execute() as Promise<(typeof dealActivities.$inferSelect)[]>;
}

export async function createFollowUp(
  tx: TxOrDb,
  params: {
    companyId: string;
    dealId: string;
    day: string;
    body?: string | null;
    assignedToUserId: string | null;
    createdByUserId: string | null;
  },
) {
  const [row] = await tx
    .insert(dealActivities)
    .values({
      companyId: params.companyId,
      dealId: params.dealId,
      type: 'follow_up',
      body: params.body?.trim() || null,
      dueAt: lagosDayStart(params.day),
      assignedToUserId: params.assignedToUserId,
      createdByUserId: params.createdByUserId,
    })
    .returning()
    .execute();
  return row as typeof dealActivities.$inferSelect;
}

/**
 * Closes the deal's open follow-ups without marking them done.
 *
 * 'owner' closes only the ones on the owner (or nobody): a move replaces
 * the deal's next step, but a task handed to someone else stands. 'all'
 * is for won, lost and archived deals, which need no next step at all.
 */
export async function cancelOpenFollowUps(
  tx: TxOrDb,
  deal: { id: string; ownerUserId: string | null },
  at: Date,
  which: 'owner' | 'all',
): Promise<string[]> {
  const ownerOnly =
    which === 'owner'
      ? deal.ownerUserId
        ? or(
            eq(dealActivities.assignedToUserId, deal.ownerUserId),
            isNull(dealActivities.assignedToUserId),
          )
        : isNull(dealActivities.assignedToUserId)
      : undefined;

  const rows = await tx
    .update(dealActivities)
    .set({ cancelledAt: at, updatedAt: at })
    .where(and(eq(dealActivities.dealId, deal.id), isOpenFollowUp, ownerOnly))
    .returning({ id: dealActivities.id })
    .execute();
  return rows.map((r: { id: string }) => r.id);
}

export async function reopenFollowUps(tx: TxOrDb, ids: string[]) {
  if (!ids.length) return;
  await tx
    .update(dealActivities)
    .set({ cancelledAt: null, updatedAt: new Date() })
    .where(inArray(dealActivities.id, ids))
    .execute();
}

export async function syncNextFollowUp(tx: TxOrDb, dealId: string) {
  await tx
    .update(deals)
    .set({
      // Aliased: drizzle leaves column names unqualified in an update, so
      // they're spelled out against the subquery's own table.
      nextFollowUpAt: sql`(
        SELECT min(a.due_at) FROM ${dealActivities} AS a
        WHERE a.deal_id = ${dealId}
          AND a.type = 'follow_up'
          AND a.done_at IS NULL
          AND a.cancelled_at IS NULL
      )`,
    })
    .where(eq(deals.id, dealId))
    .execute();
}

/**
 * Someone has just been in touch on this deal: the owner's follow-ups due
 * by today are done, and a live deal left without one gets its next, on
 * the stage's own number of days. Returns how many it ticked off.
 *
 * A follow-up planned for a later day, or handed to someone else, stands.
 */
export async function tickOffDueFollowUps(
  tx: TxOrDb,
  params: {
    deal: {
      id: string;
      companyId: string;
      ownerUserId: string | null;
      neededBy: string | null;
    };
    stage: StageForFollowUp | null;
    /** Who was in touch; null when SalesCenta sent the message. */
    userId: string | null;
    /** When they were in touch, for one logged after the fact. */
    contactAt?: Date;
    now?: Date;
  },
): Promise<number> {
  const { deal, stage, userId } = params;
  const now = params.now ?? new Date();
  const today = lagosToday(now);
  const contactDay = lagosToday(params.contactAt ?? now);
  const mine = [deal.ownerUserId, userId].filter((id): id is string => !!id);

  const done = await tx
    .update(dealActivities)
    .set({
      doneAt: now,
      occurredAt: now,
      updatedAt: now,
      meta: sql`coalesce(${dealActivities.meta}, '{}'::jsonb) || ${JSON.stringify(
        { ...(userId ? { doneBy: userId } : {}), automatic: true },
      )}::jsonb`,
    })
    .where(
      and(
        eq(dealActivities.dealId, deal.id),
        isOpenFollowUp,
        lt(dealActivities.dueAt, lagosDayStart(addDays(today, 1))),
        // Last week's call can't settle a follow-up set since.
        lt(dealActivities.createdAt, lagosDayStart(addDays(contactDay, 1))),
        mine.length
          ? or(
              inArray(dealActivities.assignedToUserId, mine),
              isNull(dealActivities.assignedToUserId),
            )
          : isNull(dealActivities.assignedToUserId),
      ),
    )
    .returning({ id: dealActivities.id })
    .execute();

  if (done.length && stage && needsFollowUp(stage.type)) {
    const left = await openFollowUps(tx, deal.id);
    if (!left.length) {
      const next =
        stage.type === 'open'
          ? decideFollowUp({ stage, today, neededBy: deal.neededBy })
          : null;
      const day =
        // A needed-by date of today would come straight back.
        next?.kind === 'date' && next.day > today
          ? next.day
          : addDays(today, TICKED_OFF_NEXT_DAYS);
      await createFollowUp(tx, {
        companyId: deal.companyId,
        dealId: deal.id,
        day,
        assignedToUserId: deal.ownerUserId,
        createdByUserId: null,
      });
    }
  }
  await syncNextFollowUp(tx, deal.id);
  return done.length;
}
