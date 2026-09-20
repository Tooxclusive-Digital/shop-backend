import { Controller, Get, UseGuards } from '@nestjs/common';
import { NavService } from 'src/domains/nav/nav.service';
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
   */
  @Get()
  async getContext(@CurrentUser() user: User) {
    return this.nav.getContext(user.companyId);
  }
}
