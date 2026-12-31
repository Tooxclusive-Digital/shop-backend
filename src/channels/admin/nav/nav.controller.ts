import { Controller, Get, Headers, UseGuards } from '@nestjs/common';
import { NavService } from 'src/domains/nav/nav.service';
import { pluginMapForClient } from 'src/domains/company-settings/plugins.registry';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';

@Controller('nav')
@UseGuards(JwtAuthGuard)
export class NavController extends BaseController {
  constructor(private readonly nav: NavService) {
    super();
  }

  /**
   * Everything the sidebar needs to decide what to render.
   *
   * No badge counts: those are store-scoped and change constantly,
   * where this changes rarely and belongs to the company — see
   * nav.service.ts.
   *
   * The app only gets the plugins its version can show: it counts the
   * ones that are off for the badge on its Plugins row (pluginsForClient).
   */
  @Get()
  async getContext(
    @CurrentUser() user: User,
    @Headers('user-agent') userAgent?: string,
  ) {
    const context = await this.nav.getContext(user.companyId);
    return {
      ...context,
      // For rows that go by role, as Automations does.
      role: user.role,
      plugins: pluginMapForClient(context.plugins, userAgent),
    };
  }
}
