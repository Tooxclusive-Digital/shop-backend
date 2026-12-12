import {
  BadRequestException,
  Controller,
  Get,
  ParseUUIDPipe,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StockPlanningService } from 'src/domains/commerce/inventory/services/stock-planning.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';

const DAY = 86_400_000;

@Controller('inventory/planning')
@UseGuards(JwtAuthGuard, PlanGuard)
export class StockPlanningController extends BaseController {
  constructor(private readonly planning: StockPlanningService) {
    super();
  }

  /**
   * The lines Rebalance Suggestions proposes from one location to
   * another, over the report's window (the last 30 days when not given),
   * for the new transfer page to start from.
   */
  @Get('transfer-suggestions')
  @RequirePlanFeature('multiLocation')
  @SetMetadata('permissions', ['inventory.transfers.create'])
  transferSuggestions(
    @CurrentUser() user: User,
    @Query('fromLocationId', ParseUUIDPipe) fromLocationId: string,
    @Query('toLocationId', ParseUUIDPipe) toLocationId: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('storeId') storeId?: string,
  ) {
    const end = until ? new Date(until) : new Date();
    const start = since ? new Date(since) : new Date(end.getTime() - 30 * DAY);
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      start >= end ||
      end.getTime() - start.getTime() > 366 * DAY
    ) {
      throw new BadRequestException('Choose a window of up to a year.');
    }
    return this.planning.transferSuggestions(user.companyId, {
      fromLocationId,
      toLocationId,
      since: start,
      until: end,
      storeId: storeId || undefined,
    });
  }
}
