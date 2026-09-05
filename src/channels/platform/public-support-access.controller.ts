import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { SupportAccessService } from 'src/domains/support-access/services/support-access.service';

/**
 * The merchant's side of a support access request, reached from a link in
 * their email.
 *
 * Unauthenticated by design: the merchant may not be logged in when they
 * open the email, and requiring a login before they can *deny* a request
 * would be backwards. The token is the credential — 32 random bytes,
 * stored only as a hash, single-purpose and time-boxed.
 *
 * Throttled because these endpoints are reachable by anyone with a URL:
 * without it, a token could be brute-forced given enough attempts.
 */
@Controller('support-access')
@UseGuards(ThrottlerGuard)
export class PublicSupportAccessController extends BaseController {
  constructor(private readonly supportAccess: SupportAccessService) {
    super();
  }

  /** What is being asked, and why — shown before the merchant decides. */
  @Get(':token')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async describe(@Param('token') token: string) {
    return this.supportAccess.describeForConsent(token);
  }

  @Post(':token/approve')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async approve(@Param('token') token: string) {
    return this.supportAccess.approve(token);
  }

  @Post(':token/deny')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async deny(@Param('token') token: string) {
    return this.supportAccess.deny(token);
  }
}
