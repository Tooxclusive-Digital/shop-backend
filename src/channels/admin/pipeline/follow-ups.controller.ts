import { Controller, Get, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import { FollowUpsService } from 'src/domains/pipeline/follow-ups.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { FollowUpsEnabledGuard } from './follow-ups-enabled.guard';
import {
  FollowUpDueCountQueryDto,
  FollowUpListQueryDto,
  TeamActivityQueryDto,
} from './dto/pipeline.dto';

/**
 * Follow-ups across stores. Ticking one off and snoozing it stay on the
 * deal's routes, which this list's rows point at.
 */
@Controller('follow-ups')
@UseGuards(JwtAuthGuard, FollowUpsEnabledGuard)
export class FollowUpsController extends BaseController {
  constructor(private readonly followUps: FollowUpsService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['deals.read'])
  list(@CurrentUser() user: User, @Query() query: FollowUpListQueryDto) {
    return this.followUps.list(user, query);
  }

  /**
   * What the team logged across a store's deals, newest first: for
   * owners and managers, who see every deal.
   */
  @Get('activity')
  @SetMetadata('permissions', ['deals.read', 'deals.read_all'])
  activity(@CurrentUser() user: User, @Query() query: TeamActivityQueryDto) {
    return this.followUps.activity(user, query);
  }

  /** Yours due today, overdue included: the nav badge. */
  @Get('due-count')
  @SetMetadata('permissions', ['deals.read'])
  dueCount(
    @CurrentUser() user: User,
    @Query() query: FollowUpDueCountQueryDto,
  ) {
    return this.followUps.dueCount(user, query);
  }
}
