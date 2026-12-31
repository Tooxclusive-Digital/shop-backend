import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformHealthService } from 'src/domains/platform/health/platform-health.service';
import { PlatformAdminGuard } from './platform-admin.guard';

/**
 * How SalesCenta itself is doing, for the support app's Health page.
 * Platform-only, behind the shared internal key; the support app lets
 * owners in only.
 */
@Controller('platform/health')
@UseGuards(PlatformAdminGuard)
export class PlatformHealthController extends BaseController {
  constructor(private readonly health: PlatformHealthService) {
    super();
  }

  @Get()
  view() {
    return this.health.view();
  }

  /** Checks again now. Changes only the saved results; emails nobody. */
  @Post('run')
  @HttpCode(200)
  async run() {
    await this.health.runChecks();
    return this.health.view();
  }
}
