import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { SupportAccessService } from 'src/domains/support-access/services/support-access.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { RequestSupportAccessDto } from './dto/support-access.dto';

/**
 * Support staff's side: ask a merchant for access, and see what has been
 * asked before.
 *
 * Behind PlatformAdminGuard, which authenticates the calling *server*
 * (the support app) via a shared secret. The acting operator's identity
 * comes from the body — support/ knows who is signed in and passes it —
 * and is recorded on the grant so no request is unattributed.
 *
 * Notably absent: anything that approves a grant. Only the merchant can
 * do that, from their own email.
 */
@Controller('platform/support-access')
@UseGuards(PlatformAdminGuard)
export class PlatformSupportAccessController extends BaseController {
  constructor(private readonly supportAccess: SupportAccessService) {
    super();
  }

  @Post('request')
  async request(@Body() dto: RequestSupportAccessDto) {
    return this.supportAccess.requestAccess({
      companyId: dto.companyId,
      requestedByAdminUserId: dto.requestedByAdminUserId,
      reason: dto.reason,
    });
  }

  /** History for one company — what was asked, when, and how it ended. */
  @Get('company/:companyId')
  async listForCompany(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.supportAccess.listForCompany(companyId);
  }
}
