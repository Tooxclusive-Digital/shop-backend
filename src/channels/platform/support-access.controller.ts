import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { SupportAccessService } from 'src/domains/support-access/services/support-access.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import {
  IssueImpersonationTokenDto,
  RequestSupportAccessDto,
} from './dto/support-access.dto';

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

  /** Find a store owner to request access from. */
  @Get('search')
  async search(@Query('q') q: string) {
    return this.supportAccess.searchOwners(q ?? '');
  }

  @Post('request')
  async request(@Body() dto: RequestSupportAccessDto) {
    return this.supportAccess.requestAccess({
      merchantUserId: dto.merchantUserId,
      requestedByAdminUserId: dto.requestedByAdminUserId,
      reason: dto.reason,
    });
  }

  /**
   * Exchange an approved grant for a token that acts as the merchant.
   *
   * The grant is re-checked here on every call, so a merchant who revokes
   * mid-session cuts support off at the next request rather than when the
   * current token happens to expire.
   */
  @Post(':grantId/token')
  async issueToken(
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @Body() dto: IssueImpersonationTokenDto,
  ) {
    return this.supportAccess.issueImpersonationToken({
      grantId,
      actingAdminUserId: dto.actingAdminUserId,
    });
  }

  /**
   * Start a session and get a one-time code to hand to admin.
   *
   * Returns a code rather than the token: support/ never holds a live
   * credential for a merchant's account, so it cannot leak one through a
   * redirect, its logs, or a screen share.
   */
  @Post(':grantId/handoff')
  async handoff(
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @Body() dto: IssueImpersonationTokenDto,
  ) {
    return this.supportAccess.createHandoffCode({
      grantId,
      actingAdminUserId: dto.actingAdminUserId,
    });
  }

  /** Everything this operator has requested — the support UI's main list. */
  @Get('mine/:adminUserId')
  async listMine(@Param('adminUserId', ParseUUIDPipe) adminUserId: string) {
    return this.supportAccess.listForOperator(adminUserId);
  }

  /** History for one company — what was asked, when, and how it ended. */
  @Get('company/:companyId')
  async listForCompany(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.supportAccess.listForCompany(companyId);
  }
}
