import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { dealActivities, deals } from 'src/infrastructure/drizzle/schema';
import type { TxOrDb } from './deal-access.service';
import { lagosDayStart } from './follow-up-rules';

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
