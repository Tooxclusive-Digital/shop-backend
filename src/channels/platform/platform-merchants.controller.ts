import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformMerchantsService } from 'src/domains/platform/services/platform-merchants.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SetTrialEmailsDto } from './dto/set-trial-emails.dto';

/**
 * Merchants from the support app's side. Platform-only, behind the shared
 * internal key.
 */
@Controller('platform/merchants')
@UseGuards(PlatformAdminGuard)
export class PlatformMerchantsController extends BaseController {
  constructor(private readonly merchants: PlatformMerchantsService) {
    super();
  }

  /** Search by company name or a team member's email; empty = on trial now. */
  @Get()
  search(@Query('q') q?: string) {
    return this.merchants.search(q ?? '');
  }

  /** Mute or unmute the automated trial emails for one merchant. */
  @Patch(':companyId/trial-emails')
  setTrialEmails(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() dto: SetTrialEmailsDto,
  ) {
    return this.merchants.setTrialEmailsMuted(
      companyId,
      dto.muted,
      dto.changedBy,
    );
  }
}
