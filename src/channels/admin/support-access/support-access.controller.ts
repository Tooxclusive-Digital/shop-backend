import {
  Controller,
  ForbiddenException,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { SupportAccessService } from 'src/domains/support-access/services/support-access.service';

/**
 * The merchant's own view of support access, from inside their account.
 *
 * Deliberately not permission-gated: seeing who has been in your account
 * and ending it is not an administrative privilege, it is the control
 * that makes granting access tolerable in the first place. Any user of
 * the company can do both.
 */
// 'account/support-access', not 'support-access': the public consent
// page (platform/public-support-access.controller.ts) owns that prefix,
// and its URL is baked into already-sent emails. Two controllers on the
// same path is a boot-time crash under Fastify, not a runtime surprise.
@Controller('account/support-access')
@UseGuards(JwtAuthGuard)
export class AdminSupportAccessController extends BaseController {
  constructor(private readonly supportAccess: SupportAccessService) {
    super();
  }

  /** History: what support asked for, when, and how it ended. */
  @Get()
  async list(@CurrentUser() user: User) {
    return this.supportAccess.listForCompany(user.companyId);
  }

  /** The live grant, if any — what the in-app banner reads. */
  @Get('active')
  async active(@CurrentUser() user: User) {
    // Nothing for the operator who is doing the impersonating: the banner
    // this feeds is the merchant's notice that someone else is in their
    // account, and their control to end it. Showing it to support would
    // let them close their own session by accident, and would tell them
    // nothing they do not already know.
    if (user.impersonatedBy) return null;

    const grant = await this.supportAccess.findActiveGrant(user.companyId);
    if (!grant) return null;
    return {
      id: grant.id,
      reason: grant.reason,
      consentedAt: grant.consentedAt,
      sessionExpiresAt: grant.sessionExpiresAt,
    };
  }

  @Post(':id/revoke')
  async revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @Ip() ip: string,
  ) {
    // Ending the session is the merchant's decision. An operator acting
    // in their account is not them, and hiding the button while leaving
    // the route open would be a UI detail standing in for a rule.
    if (user.impersonatedBy) {
      throw new ForbiddenException(
        'Only the store owner can end a support session.',
      );
    }

    return this.supportAccess.revoke(id, user.companyId, {
      id: user.id,
      ip,
    });
  }
}
