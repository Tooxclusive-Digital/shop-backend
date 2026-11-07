import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { DashboardHomeSummaryService } from 'src/domains/analytics/services/dashboard-home-summary.service';
import { homeSummaryFor } from 'src/domains/analytics/services/home-summary-visibility';

/**
 * Unlike the rest of the analytics controllers, this is open to every
 * role, because everyone lands on Overview. What comes back depends on
 * the role: see homeSummaryFor.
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
    const summary = await this.homeSummary.homeSummary({
      companyId: user.companyId,
      storeId,
      from: new Date(from),
      to: new Date(to),
    });

    return homeSummaryFor(summary, user);
  }
}
