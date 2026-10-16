import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  dealActivities,
  deals,
  pipelines,
  pipelineStages,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import {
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

type DealRow = typeof deals.$inferSelect;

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
        return { deal, moveId: null as string | null, unchanged: true };
      }
      const from = await this.stageById(tx, deal.stageId);

      assertMoveAllowed({
        targetType: target.type,
        onHoldReason: input.onHoldReason,
        lostReason: input.lostReason,
      });

      const decision = decideFollowUp({
        stage: target,
        today: lagosToday(),
        given: input.nextFollowUpOn,
        onHoldReason: input.onHoldReason,
        neededBy: deal.neededBy,
      });
      if (decision.kind === 'required') {
        throw new BadRequestException(
          `Pick a date for the next follow-up in ${target.name}`,
        );
      }

      const now = new Date();
      const cancelledIds = await cancelOpenFollowUps(
        tx,
        deal,
        now,
        decision.kind === 'none' ? 'all' : 'owner',
      );
      const created =
        decision.kind === 'date'
          ? await createFollowUp(tx, {
              companyId: deal.companyId,
              dealId: deal.id,
              day: decision.day,
              assignedToUserId: deal.ownerUserId,
              createdByUserId: actor.id,
            })
          : null;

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
          lostReason:
            target.type === 'lost' ? (input.lostReason ?? null) : null,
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
          createdByUserId: actor.id,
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
                  toPipelineName: await this.pipelineName(
                    tx,
                    target.pipelineId,
                  ),
                }
              : {}),
            onHoldReason: moved.onHoldReason,
            lostReason: moved.lostReason,
            lostNote: moved.lostNote,
            nextFollowUpOn: decision.kind === 'date' ? decision.day : null,
            undo: {
              before: snapshot,
              cancelledFollowUpIds: cancelledIds,
              createdFollowUpId: created?.id ?? null,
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
            createdFollowUpId: string | null;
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

      if (undo.createdFollowUpId) {
        await tx
          .delete(dealActivities)
          .where(
            and(
              eq(dealActivities.id, undo.createdFollowUpId),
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
        .set({ doneAt: now, occurredAt: now, updatedAt: now })
        .where(eq(dealActivities.id, followUp.id))
        .execute();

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
