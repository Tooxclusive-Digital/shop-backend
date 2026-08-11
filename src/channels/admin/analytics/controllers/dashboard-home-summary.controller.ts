import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { DashboardHomeSummaryService } from 'src/domains/analytics/services/dashboard-home-summary.service';

/**
 * Unlike the rest of the analytics controllers, this is auth-only — no
 * 'analytics.read' permission gate — because the Overview homepage's
 * summary row and quick-action pills are shown to every role, not just
 * roles with analytics access.
 *
 * GET /api/dashboard/home-summary?from=...&to=...&storeId=...
 */
@Controller('dashboard/home-summary')
@UseGuards(JwtAuthGuard)
export class DashboardHomeSummaryController extends BaseController {
  constructor(private readonly homeSummary: DashboardHomeSummaryService) {
    super();
  }

  @Get()
  async get(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId: string,
  ) {
    return this.homeSummary.homeSummary({
      companyId: user.companyId,
      storeId,
      from: new Date(from),
      to: new Date(to),
    });
  }
}
