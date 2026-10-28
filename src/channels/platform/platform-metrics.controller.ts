import { Controller, Get, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformMetricsService } from 'src/domains/platform/services/platform-metrics.service';
import { PlatformAdminGuard } from './platform-admin.guard';

/**
 * Platform-wide business figures for the support app's dashboard.
 * Platform-only, behind the shared internal key.
 */
@Controller('platform/metrics')
@UseGuards(PlatformAdminGuard)
export class PlatformMetricsController extends BaseController {
  constructor(private readonly metrics: PlatformMetricsService) {
    super();
  }

  @Get('overview')
  overview() {
    return this.metrics.overview();
  }
}
