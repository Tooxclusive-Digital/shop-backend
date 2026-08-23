import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from '../common/types/user.type';
import { NavUsageSignalsService } from 'src/domains/admin-nav/nav-usage-signals.service';

/**
 * Auth-only, no permission gate — every role sees the sidebar, so its
 * progressive-disclosure signal can't be blocked behind any one
 * feature's own permission (a staff member without discounts.read still
 * needs to know their sidebar shouldn't dangle "Discounts" until used).
 *
 * GET /api/nav/usage-signals?storeId=...
 */
@Controller('nav/usage-signals')
@UseGuards(JwtAuthGuard)
export class NavUsageSignalsController extends BaseController {
  constructor(private readonly usageSignals: NavUsageSignalsService) {
    super();
  }

  @Get()
  get(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    return this.usageSignals.getSignals(user.companyId, storeId);
  }
}
