import { Controller, Get, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { DashboardAnalyticsService } from 'src/domains/analytics/services/dashboard-analytics.service';
import { User } from 'src/domains/iam/types/user.type';

@Controller('analytics/dashboard')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('analyticsDeep')
@SetMetadata('permissions', ['analytics.read'])
export class DashboardAnalyticsController extends BaseController {
  constructor(private readonly dash: DashboardAnalyticsService) {
    super();
  }

  // Handler-level gate overrides the controller's analyticsDeep — the
  // headline numbers (page views / visits) are basic-tier so every plan's
  // home screen can show them; the deeper routes below stay Growth+.
  @RequirePlanFeature('analyticsBasic')
  @Get('overview')
  async overview(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
  ) {
    const data = await this.dash.overview({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
    });
    return data;
  }

  /** Live view: visitors on the website right now (polled by the admin). */
  @Get('live')
  async live(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    return this.dash.live({
      companyId: user.companyId,
      storeId: storeId || null,
    });
  }

  @Get('top-pages')
  async topPages(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.dash.topPages({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
      limit: Number(limit ?? 20),
    });
    return data;
  }

  @Get('landing-pages')
  async landingPages(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.dash.landingPages({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
      limit: Number(limit ?? 20),
    });
    return data;
  }

  // trend chart for the overview page
  // Basic-tier: same headline series the overview cards' sparkline uses.
  @RequirePlanFeature('analyticsBasic')
  @Get('timeseries')
  async timeseries(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
    @Query('bucket') bucket?: 'hour' | 'day',
  ) {
    const data = await this.dash.timeseries({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
      bucket: bucket ?? 'day',
    });
    return data;
  }

  @Get('traffic-sources')
  async trafficSources(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.dash.trafficSources({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
      limit: Number(limit ?? 10),
    });
  }

  @Get('funnel')
  async funnel(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
  ) {
    return this.dash.conversionFunnel({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
    });
  }

  // Visits that clicked through to the store's WhatsApp.
  @Get('whatsapp')
  async whatsapp(
    @CurrentUser() user: User,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.dash.whatsappClicks({
      companyId: user.companyId,
      storeId: storeId ?? null,
      from: new Date(from),
      to: new Date(to),
      limit: Math.min(Math.max(Number(limit ?? 5) || 5, 1), 20),
    });
  }
}
