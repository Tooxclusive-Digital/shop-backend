import { HttpException, Injectable, Logger } from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { DealActor } from './deal-access.service';
import { DealMovesService } from './deal-moves.service';
import { DealsService } from './deals.service';
import { DealNotifier } from './deal-notifier.service';
import { BulkDealsInput } from './inputs';

/**
 * One action over many deals from the list. Each deal goes through the
 * same path as a single change, in its own transaction, so the rules
 * can't drift: a deal someone else just changed, or one the action
 * doesn't fit, is skipped and named, and the rest go ahead.
 */
@Injectable()
export class DealBulkService {
  private readonly logger = new Logger(DealBulkService.name);

  constructor(
    private readonly deals: DealsService,
    private readonly moves: DealMovesService,
    private readonly notifier: DealNotifier,
  ) {}

  async run(actor: DealActor, input: BulkDealsInput, user?: User, ip?: string) {
    const done: { id: string; moveId: string | null }[] = [];
    const failed: { id: string; message: string }[] = [];
    const handedOver: string[] = [];

    for (const { id, version } of input.deals) {
      try {
        let moveId: string | null = null;
        switch (input.action) {
          case 'move': {
            const moved = await this.moves.move(
              actor,
              id,
              {
                stageId: input.stageId!,
                version,
                nextFollowUpOn: input.nextFollowUpOn,
                onHoldReason: input.onHoldReason,
                lostReason: input.lostReason,
                lostNote: input.lostNote,
              },
              user,
              ip,
            );
            moveId = moved.moveId;
            break;
          }
          case 'owner': {
            const changes = await this.deals.applyUpdate(
              actor,
              id,
              { version, ownerUserId: input.ownerUserId ?? null },
              user,
              ip,
            );
            if (changes.some((c) => c.field === 'ownerUserId')) {
              handedOver.push(id);
            }
            break;
          }
          case 'snooze':
            await this.moves.snoozeDeal(actor, id, {
              dueOn: input.dueOn!,
              version,
            });
            break;
          case 'archive':
            await this.deals.applyArchive(actor, id, version, user, ip);
            break;
        }
        done.push({ id, moveId });
      } catch (err) {
        if (!(err instanceof HttpException)) {
          this.logger.error(`Bulk ${input.action} failed for deal ${id}`, err);
        }
        failed.push({
          id,
          message:
            err instanceof HttpException
              ? err.message
              : 'Something went wrong with this one',
        });
      }
    }

    // One message to the new owner for the lot, not one per deal.
    if (input.action === 'owner' && input.ownerUserId) {
      await this.notifier.handedOver(actor, handedOver, input.ownerUserId);
    }

    return { done, failed };
  }
}
