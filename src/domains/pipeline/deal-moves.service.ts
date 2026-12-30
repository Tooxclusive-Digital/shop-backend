import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  dealActivities,
  dealEventsProcessed,
  deals,
  pipelines,
  pipelineStages,
} from 'src/infrastructure/drizzle/schema';
import type { PipelineStageTrigger } from 'src/infrastructure/drizzle/schema/enum.schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import {
  addDays,
  assertMoveAllowed,
  decideFollowUp,
  isDay,
  lagosDayStart,
  lagosToday,
  needsFollowUp,
} from './follow-up-rules';
import {
  cancelOpenFollowUps,
  createFollowUp,
  openFollowUps,
  reopenFollowUps,
  syncNextFollowUp,
} from './deal-follow-ups';
import {
  CompleteFollowUpInput,
  MoveDealInput,
  SnoozeDealInput,
  SnoozeFollowUpInput,
} from './inputs';

export const STALE_DEAL_MESSAGE =
  'This deal changed since you opened it. Refresh to see the latest.';

/** How long after a move its Undo still works. */
const UNDO_WINDOW_MS = 10 * 60 * 1000;

/**
 * An event moving a deal into a stage that has no follow-up default
 * can't ask anyone for a date, so it sets one this many days out.
 */
export const AUTOMATIC_FOLLOW_UP_DAYS = 2;

type DealRow = typeof deals.$inferSelect;
type StageRow = typeof pipelineStages.$inferSelect;

/** Who made a move: a person, or SalesCenta on an event. */
type MovedBy =
  | { userId: string }
  | {
      userId: null;
      // 'quiet': closed by the "Close quiet deals" automation.
      trigger: PipelineStageTrigger | 'quiet';
      /** What it came from, for the timeline: { quoteNumber } and so on. */
      source: Record<string, unknown>;
    };

/** What a move overwrote, so Undo can put it back exactly. */
type MoveSnapshot = {
  stageId: string;
  stageEnteredAt: string;
  onHoldReason: DealRow['onHoldReason'];
  lostReason: DealRow['lostReason'];
  lostNote: string | null;
  wonAt: string | null;
  lostAt: string | null;
};

@Injectable()
export class DealMovesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly auditService: AuditLogService,
  ) {}

  /**
   * Closes a live deal nobody has touched, for the store's "Close quiet
   * deals" automation: Lost, no response, with the same undo and history
   * as a move by hand. False when the pipeline has no lost stage, or the
   * deal was closed meanwhile.
   */
  async closeQuiet(dealId: string, days: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [deal] = (await tx
        .select()
        .from(deals)
        .where(eq(deals.id, dealId))
        .for('update')
        .limit(1)
        .execute()) as DealRow[];
      if (!deal || deal.archivedAt) return false;
      const current = await this.stageById(tx, deal.stageId);
      if (!current || !needsFollowUp(current.type)) return false;
      const target = await this.lostStage(tx, deal.pipelineId);
      if (!target) return false;
      await this.applyMove(
        tx,
        deal,
        target,
        { lostReason: 'no_response' },
        { userId: null, trigger: 'quiet', source: { days } },
      );
      return true;
    });
  }

  /** The stage a pipeline's lost deals go to. */
  async lostStage(
    tx: TxOrDb,
    pipelineId: string,
  ): Promise<StageRow | undefined> {
    const [stage] = (await (tx ?? this.db)
      .select()
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.pipelineId, pipelineId),
          eq(pipelineStages.type, 'lost'),
          isNull(pipelineStages.archivedAt),
        ),
      )
      .orderBy(pipelineStages.position)
      .limit(1)
      .execute()) as StageRow[];
    return stage;
  }

  /**
   * The one way a deal changes stage: the board, the deal page and (from
   * stage 4) SalesCenta's own events all come through here.
   *
   * In one transaction: the move's rules, the follow-up it leaves the
   * deal with, and a stage_change entry carrying what Undo needs.
   */
  async move(
    actor: DealActor,
    dealId: string,
    input: MoveDealInput,
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      this.assertLive(deal);
      this.assertVersion(deal, input.version);

      // Any live stage of the deal's store: another pipeline's moves the
      // deal there.
      const target = await this.stageInStore(tx, input.stageId, deal.storeId);
      if (target.id === deal.stageId) {
        return {
          deal,
          moveId: null as string | null,
          unchanged: true,
          fromName: null as string | null,
          toName: target.name,
        };
      }
      return this.applyMove(tx, deal, target, input, { userId: actor.id });
    });

    if (!result.unchanged && user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: `Moved a deal from ${result.fromName} to ${result.toName}`,
        changes: { companyId: actor.companyId, dealId, ...input },
      });
    }

    return { moveId: result.moveId, version: result.deal.version };
  }

  /**
   * Moves a deal on because something happened elsewhere in SalesCenta: a
   * quote sent or converted, a deposit or the invoice paid. Only forward,
   * and only from an open or on-hold stage: a deal someone has already
   * moved past that stage, won, lost or archived stays where it is.
   *
   * Each event moves a deal once: the row in deal_events_processed is
   * written in the same transaction as the move.
   */
  async moveByEvent(params: {
    dealId: string;
    trigger: PipelineStageTrigger;
    sourceId: string;
    source: Record<string, unknown>;
  }) {
    return this.db.transaction(async (tx) => {
      const [deal] = (await tx
        .select()
        .from(deals)
        .where(eq(deals.id, params.dealId))
        .for('update')
        .limit(1)
        .execute()) as DealRow[];
      if (!deal || deal.archivedAt) return null;

      const current = await this.stageById(tx, deal.stageId);
      if (!current || !needsFollowUp(current.type)) return null;

      const [target] = (await tx
        .select()
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.pipelineId, deal.pipelineId),
            eq(pipelineStages.trigger, params.trigger),
            isNull(pipelineStages.archivedAt),
          ),
        )
        .orderBy(pipelineStages.position)
        .limit(1)
        .execute()) as StageRow[];
      if (!target || target.id === current.id) return null;
      // Never back: from an open stage only to one further on. On hold
      // sits apart from the order, so a deposit can bring a deal off it.
      if (current.type === 'open' && target.position <= current.position) {
        return null;
      }
      // An event can't say why a deal is on hold or lost.
      if (target.type === 'on_hold' || target.type === 'lost') return null;

      const [first] = await tx
        .insert(dealEventsProcessed)
        .values({
          dealId: deal.id,
          eventType: params.trigger,
          sourceId: params.sourceId,
        })
        .onConflictDoNothing()
        .returning({ dealId: dealEventsProcessed.dealId })
        .execute();
      if (!first) return null;

      return this.applyMove(
        tx,
        deal,
        target,
        {},
        { userId: null, trigger: params.trigger, source: params.source },
      );
    });
  }

  /**
   * The move itself, inside the caller's transaction, once the deal is
   * locked and the move allowed: the follow-up it leaves the deal with,
   * a won stage's after-sale follow-ups, and a stage_change entry
   * carrying what Undo needs. People and events both come through here.
   */
  private async applyMove(
    tx: TxOrDb,
    deal: DealRow,
    target: StageRow,
    input: Omit<MoveDealInput, 'stageId' | 'version'>,
    by: MovedBy,
  ) {
    const from = await this.stageById(tx, deal.stageId);

    assertMoveAllowed({
      targetType: target.type,
      onHoldReason: input.onHoldReason,
      lostReason: input.lostReason,
    });

    const today = lagosToday();
    let decision = decideFollowUp({
      stage: target,
      today,
      given: input.nextFollowUpOn,
      onHoldReason: input.onHoldReason,
      neededBy: deal.neededBy,
    });
    if (decision.kind === 'required') {
      if (by.userId) {
        throw new BadRequestException(
          `Pick a date for the next follow-up in ${target.name}`,
        );
      }
      decision = {
        kind: 'date',
        day: addDays(today, AUTOMATIC_FOLLOW_UP_DAYS),
      };
    }

    const now = new Date();
    const cancelledIds = await cancelOpenFollowUps(
      tx,
      deal,
      now,
      decision.kind === 'none' ? 'all' : 'owner',
    );
    const createdIds: string[] = [];
    if (decision.kind === 'date') {
      const row = await createFollowUp(tx, {
        companyId: deal.companyId,
        dealId: deal.id,
        day: decision.day,
        assignedToUserId: deal.ownerUserId,
        createdByUserId: by.userId,
      });
      createdIds.push(row.id);
    }
    // Won: the stage's after-sale follow-ups (a restock check, next
    // season, a testimonial), each on its day.
    if (target.type === 'won') {
      for (const f of target.afterWonFollowUps ?? []) {
        const row = await createFollowUp(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          day: addDays(today, f.days),
          body: f.title,
          assignedToUserId: deal.ownerUserId,
          createdByUserId: by.userId,
        });
        createdIds.push(row.id);
      }
    }

    const snapshot: MoveSnapshot = {
      stageId: deal.stageId,
      stageEnteredAt: deal.stageEnteredAt.toISOString(),
      onHoldReason: deal.onHoldReason,
      lostReason: deal.lostReason,
      lostNote: deal.lostNote,
      wonAt: deal.wonAt?.toISOString() ?? null,
      lostAt: deal.lostAt?.toISOString() ?? null,
    };
    const version = deal.version + 1;

    const [moved] = await tx
      .update(deals)
      .set({
        pipelineId: target.pipelineId,
        stageId: target.id,
        stageEnteredAt: now,
        onHoldReason:
          target.type === 'on_hold' ? (input.onHoldReason ?? null) : null,
        lostReason: target.type === 'lost' ? (input.lostReason ?? null) : null,
        lostNote:
          target.type === 'lost' ? input.lostNote?.trim() || null : null,
        wonAt: target.type === 'won' ? now : null,
        lostAt: target.type === 'lost' ? now : null,
        version,
        updatedAt: now,
      })
      .where(eq(deals.id, deal.id))
      .returning()
      .execute();
    await syncNextFollowUp(tx, deal.id);

    const [entry] = await tx
      .insert(dealActivities)
      .values({
        companyId: deal.companyId,
        dealId: deal.id,
        type: 'stage_change',
        occurredAt: now,
        createdByUserId: by.userId,
        meta: {
          fromStageId: from?.id ?? deal.stageId,
          fromStageName: from?.name ?? null,
          toStageId: target.id,
          toStageName: target.name,
          toStageType: target.type,
          ...(target.pipelineId !== deal.pipelineId
            ? {
                fromPipelineId: deal.pipelineId,
                toPipelineId: target.pipelineId,
                toPipelineName: await this.pipelineName(tx, target.pipelineId),
              }
            : {}),
          // Moved by SalesCenta: what happened, and on what.
          ...(by.userId === null
            ? { trigger: by.trigger, source: by.source }
            : {}),
          onHoldReason: moved.onHoldReason,
          lostReason: moved.lostReason,
          lostNote: moved.lostNote,
          nextFollowUpOn: decision.kind === 'date' ? decision.day : null,
          undo: {
            before: snapshot,
            cancelledFollowUpIds: cancelledIds,
            createdFollowUpIds: createdIds,
            version,
          },
        },
      })
      .returning({ id: dealActivities.id })
      .execute();

    return {
      deal: moved as DealRow,
      moveId: entry.id as string,
      unchanged: false,
      fromName: from?.name ?? null,
      toName: target.name,
    };
  }

  /**
   * Puts a move back as if it never happened: the stage, its dates and
   * reasons, the follow-ups it closed and the one it opened.
   *
   * Only the latest move, only while nothing else has touched the deal,
   * and only for a few minutes. Anything else is a new move, not an undo.
   */
  async undoMove(
    actor: DealActor,
    dealId: string,
    moveId: string,
    user?: User,
    ip?: string,
  ) {
    const version = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });

      const [latest] = await tx
        .select()
        .from(dealActivities)
        .where(
          and(
            eq(dealActivities.dealId, deal.id),
            eq(dealActivities.type, 'stage_change'),
          ),
        )
        .orderBy(desc(dealActivities.occurredAt), desc(dealActivities.id))
        .limit(1)
        .execute();

      const undo = (latest?.meta as any)?.undo as
        | {
            before: MoveSnapshot;
            cancelledFollowUpIds: string[];
            // One id before stage 4; a list since (after-sale follow-ups).
            createdFollowUpId?: string | null;
            createdFollowUpIds?: string[];
            version: number;
          }
        | undefined;

      const tooLate =
        !latest ||
        latest.id !== moveId ||
        !undo ||
        undo.version !== deal.version ||
        Date.now() - new Date(latest.occurredAt).getTime() > UNDO_WINDOW_MS;
      if (tooLate) {
        throw new ConflictException("This move can't be undone any more");
      }

      const { before } = undo;
      const now = new Date();
      const restored = deal.version + 1;
      // Back to the stage's pipeline too, for a move between pipelines.
      const beforeStage = await this.stageById(tx, before.stageId);

      await tx
        .update(deals)
        .set({
          pipelineId: beforeStage?.pipelineId ?? deal.pipelineId,
          stageId: before.stageId,
          stageEnteredAt: new Date(before.stageEnteredAt),
          onHoldReason: before.onHoldReason,
          lostReason: before.lostReason,
          lostNote: before.lostNote,
          wonAt: before.wonAt ? new Date(before.wonAt) : null,
          lostAt: before.lostAt ? new Date(before.lostAt) : null,
          version: restored,
          updatedAt: now,
        })
        .where(eq(deals.id, deal.id))
        .execute();

      const created = [
        ...(undo.createdFollowUpIds ?? []),
        ...(undo.createdFollowUpId ? [undo.createdFollowUpId] : []),
      ];
      if (created.length) {
        await tx
          .delete(dealActivities)
          .where(
            and(
              inArray(dealActivities.id, created),
              isNull(dealActivities.doneAt),
            ),
          )
          .execute();
      }
      await reopenFollowUps(tx, undo.cancelledFollowUpIds);
      await tx
        .delete(dealActivities)
        .where(eq(dealActivities.id, latest.id))
        .execute();
      await syncNextFollowUp(tx, deal.id);

      return restored;
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Undid a deal move',
        changes: { companyId: actor.companyId, dealId, moveId },
      });
    }

    return { version };
  }

  /**
   * Ticks a follow-up done. An open deal can't be left with no next step,
   * so ticking off the last one needs the next one with it.
   */
  async completeFollowUp(
    actor: DealActor,
    dealId: string,
    activityId: string,
    input: CompleteFollowUpInput,
  ) {
    return this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      this.assertLive(deal);
      const followUp = await this.openFollowUp(tx, deal.id, activityId);
      const stage = await this.stageById(tx, deal.stageId);

      const others = (await openFollowUps(tx, deal.id)).filter(
        (f) => f.id !== followUp.id,
      );
      const today = lagosToday();
      const next = input.next;
      const outcome = input.outcome?.body.trim()
        ? { type: input.outcome.type, body: input.outcome.body.trim() }
        : null;

      if (next) {
        if (!isDay(next.dueOn) || next.dueOn < today) {
          throw new BadRequestException(
            'Pick today or a later day for the next follow-up',
          );
        }
      } else if (stage && needsFollowUp(stage.type) && !others.length) {
        throw new BadRequestException(
          'Set the next follow-up before ticking this one off',
        );
      }

      const now = new Date();
      await tx
        .update(dealActivities)
        // occurred_at moves to the moment it was done, so the timeline
        // shows it where it happened rather than where it was planned.
        // Who ticked it off, for the team's activity: not always whoever
        // it was for.
        .set({
          doneAt: now,
          occurredAt: now,
          updatedAt: now,
          meta: sql`coalesce(${dealActivities.meta}, '{}'::jsonb) || ${JSON.stringify(
            { doneBy: actor.id },
          )}::jsonb`,
        })
        .where(eq(dealActivities.id, followUp.id))
        .execute();

      // What happened goes on as a call, a WhatsApp or a note in its own
      // right, so it counts as work done and reads above the tick.
      if (outcome) {
        await tx
          .insert(dealActivities)
          .values({
            companyId: deal.companyId,
            dealId: deal.id,
            type: outcome.type,
            body: outcome.body,
            occurredAt: now,
            createdByUserId: actor.id,
            meta: { followUpId: followUp.id },
          })
          .execute();
      }

      if (next) {
        await createFollowUp(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          day: next.dueOn,
          body: next.body,
          assignedToUserId: deal.ownerUserId,
          createdByUserId: actor.id,
        });
      }
      return this.bump(tx, deal);
    });
  }

  async snoozeFollowUp(
    actor: DealActor,
    dealId: string,
    activityId: string,
    input: SnoozeFollowUpInput,
  ) {
    if (!isDay(input.dueOn) || input.dueOn < lagosToday()) {
      throw new BadRequestException('Pick today or a later day');
    }

    return this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      this.assertLive(deal);
      const followUp = await this.openFollowUp(tx, deal.id, activityId);

      await tx
        .update(dealActivities)
        .set({
          dueAt: lagosDayStart(input.dueOn),
          meta: sql`coalesce(${dealActivities.meta}, '{}'::jsonb) || ${JSON.stringify(
            { snoozedFrom: followUp.dueAt?.toISOString() ?? null },
          )}::jsonb`,
          updatedAt: new Date(),
        })
        .where(eq(dealActivities.id, followUp.id))
        .execute();

      return this.bump(tx, deal);
    });
  }

  /**
   * Puts the deal's next follow-up off to a later day, for the board's
   * card menu and the list, which don't point at one follow-up. A live
   * deal with nothing open gets one on that day.
   */
  async snoozeDeal(actor: DealActor, dealId: string, input: SnoozeDealInput) {
    if (!isDay(input.dueOn) || input.dueOn < lagosToday()) {
      throw new BadRequestException('Pick today or a later day');
    }

    return this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      this.assertLive(deal);
      this.assertVersion(deal, input.version);

      const [next] = await openFollowUps(tx, deal.id);
      if (next) {
        await tx
          .update(dealActivities)
          .set({
            dueAt: lagosDayStart(input.dueOn),
            meta: sql`coalesce(${dealActivities.meta}, '{}'::jsonb) || ${JSON.stringify(
              { snoozedFrom: next.dueAt?.toISOString() ?? null },
            )}::jsonb`,
            updatedAt: new Date(),
          })
          .where(eq(dealActivities.id, next.id))
          .execute();
      } else {
        const stage = await this.stageById(tx, deal.stageId);
        if (stage && !needsFollowUp(stage.type)) {
          throw new BadRequestException(
            `${stage.name} deals have no follow-ups to snooze`,
          );
        }
        await createFollowUp(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          day: input.dueOn,
          assignedToUserId: deal.ownerUserId,
          createdByUserId: actor.id,
        });
      }

      return this.bump(tx, deal);
    });
  }

  private async bump(tx: TxOrDb, deal: DealRow) {
    await syncNextFollowUp(tx, deal.id);
    const [row] = await tx
      .update(deals)
      .set({ version: deal.version + 1, updatedAt: new Date() })
      .where(eq(deals.id, deal.id))
      .returning({
        version: deals.version,
        nextFollowUpAt: deals.nextFollowUpAt,
      })
      .execute();
    return row as { version: number; nextFollowUpAt: Date | null };
  }

  private async openFollowUp(tx: TxOrDb, dealId: string, activityId: string) {
    const [row] = await tx
      .select()
      .from(dealActivities)
      .where(
        and(
          eq(dealActivities.id, activityId),
          eq(dealActivities.dealId, dealId),
          eq(dealActivities.type, 'follow_up'),
          isNull(dealActivities.doneAt),
          isNull(dealActivities.cancelledAt),
        ),
      )
      .limit(1)
      .execute();
    if (!row) throw new NotFoundException('That follow-up is already closed');
    return row as typeof dealActivities.$inferSelect;
  }

  private assertLive(deal: DealRow) {
    if (deal.archivedAt) {
      throw new BadRequestException('Restore this deal to change it');
    }
  }

  private assertVersion(deal: DealRow, version?: number) {
    if (version !== undefined && version !== deal.version) {
      throw new ConflictException(STALE_DEAL_MESSAGE);
    }
  }

  private async stageInStore(tx: TxOrDb, stageId: string, storeId: string) {
    const [stage] = await tx
      .select()
      .from(pipelineStages)
      .where(
        and(
          eq(pipelineStages.id, stageId),
          eq(pipelineStages.storeId, storeId),
          isNull(pipelineStages.archivedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!stage) {
      throw new BadRequestException("That stage isn't in this pipeline");
    }
    return stage as typeof pipelineStages.$inferSelect;
  }

  private async pipelineName(tx: TxOrDb, pipelineId: string) {
    const [row] = await tx
      .select({ name: pipelines.name })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1)
      .execute();
    return (row?.name as string | undefined) ?? null;
  }

  private async stageById(tx: TxOrDb, stageId: string) {
    const [stage] = await tx
      .select()
      .from(pipelineStages)
      .where(eq(pipelineStages.id, stageId))
      .limit(1)
      .execute();
    return (stage ?? null) as typeof pipelineStages.$inferSelect | null;
  }
}
