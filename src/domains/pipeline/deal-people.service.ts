import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { dealActivities, deals } from 'src/infrastructure/drizzle/schema';
import { DealAccessService, DealActor } from './deal-access.service';
import {
  addCollaborator,
  listCollaborators,
  logPeopleChange,
  personNames,
  removeCollaborator,
} from './deal-collaborators';
import { syncNextFollowUp } from './deal-follow-ups';
import { DealNotifier } from './deal-notifier.service';

/**
 * Who's on a deal besides its owner. The owner or a manager adds and
 * removes people; anyone on a deal can take themselves off it.
 */
@Injectable()
export class DealPeopleService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly notifier: DealNotifier,
  ) {}

  async list(actor: DealActor, dealId: string) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    return listCollaborators(this.db, deal.id);
  }

  async add(actor: DealActor, dealId: string, userId: string) {
    const added = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (deal.archivedAt) {
        throw new BadRequestException('Restore this deal to add people');
      }
      if (!this.access.canManagePeople(actor, deal)) {
        throw new ForbiddenException(
          "Only the deal's owner or a manager can add people",
        );
      }
      if (userId === deal.ownerUserId) {
        throw new BadRequestException('They already own this deal');
      }
      await this.access.assertAssignable(deal.companyId, deal.storeId, userId);

      const inserted = await addCollaborator(tx, {
        dealId: deal.id,
        userId,
        addedByUserId: actor.id,
      });
      if (inserted) {
        const name = (await personNames(tx, [userId])).get(userId) ?? '';
        await logPeopleChange(tx, {
          companyId: deal.companyId,
          dealId: deal.id,
          actorId: actor.id,
          change: 'added',
          person: { id: userId, name },
        });
        await this.bump(tx, deal);
      }
      return inserted;
    });

    if (added) await this.notifier.addedToDeal(actor, dealId, userId);
    return listCollaborators(this.db, dealId);
  }

  /**
   * Takes someone off a deal. Follow-ups they still had open go to the
   * owner, so nothing is left with a person who can no longer see it.
   */
  async remove(actor: DealActor, dealId: string, userId: string) {
    await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      const leaving = userId === actor.id;
      if (!leaving && !this.access.canManagePeople(actor, deal)) {
        throw new ForbiddenException(
          "Only the deal's owner or a manager can take people off it",
        );
      }
      const name = (await personNames(tx, [userId])).get(userId) ?? '';
      if (!(await removeCollaborator(tx, deal.id, userId))) return;

      const now = new Date();
      await tx
        .update(dealActivities)
        .set({ assignedToUserId: deal.ownerUserId, updatedAt: now })
        .where(
          and(
            eq(dealActivities.dealId, deal.id),
            eq(dealActivities.type, 'follow_up'),
            eq(dealActivities.assignedToUserId, userId),
            isNull(dealActivities.doneAt),
            isNull(dealActivities.cancelledAt),
          ),
        )
        .execute();
      await syncNextFollowUp(tx, deal.id);
      await logPeopleChange(tx, {
        companyId: deal.companyId,
        dealId: deal.id,
        actorId: actor.id,
        change: 'removed',
        person: { id: userId, name },
      });
      await this.bump(tx, deal);
    });
    return { removed: true };
  }

  private async bump(tx: any, deal: typeof deals.$inferSelect) {
    await tx
      .update(deals)
      .set({ version: deal.version + 1, updatedAt: new Date() })
      .where(eq(deals.id, deal.id))
      .execute();
  }
}
