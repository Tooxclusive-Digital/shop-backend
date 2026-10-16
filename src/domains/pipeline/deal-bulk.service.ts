import { HttpException, Injectable, Logger } from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { DealActor } from './deal-access.service';
import { DealMovesService } from './deal-moves.service';
import { DealsService } from './deals.service';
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
  ) {}

  async run(actor: DealActor, input: BulkDealsInput, user?: User, ip?: string) {
    const done: { id: string; moveId: string | null }[] = [];
    const failed: { id: string; message: string }[] = [];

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
          case 'owner':
            await this.deals.applyUpdate(
              actor,
              id,
              { version, ownerUserId: input.ownerUserId ?? null },
              user,
              ip,
            );
            break;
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

    return { done, failed };
  }
}
