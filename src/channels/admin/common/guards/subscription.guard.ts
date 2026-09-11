import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { AuthenticatedRequest } from '../types/custom-request.interface';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { ALLOW_SUSPENDED_ACCESS_KEY } from '../decorator/allow-suspended-access.decorator';

/**
 * Blanket freeze: blocks all admin API access for a company whose
 * subscription is expired (past status + grace period), except routes
 * explicitly marked @AllowSuspendedAccess() (auth, billing/subscriptions),
 * so a suspended merchant can still log in and pay to restore access.
 *
 * Runs globally alongside JwtAuthGuard — see guards.module.ts / app.module.ts.
 */
@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptions: CompanySubscriptionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowSuspended = this.reflector.getAllAndOverride<boolean>(
      ALLOW_SUSPENDED_ACCESS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowSuspended) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // No authenticated user on the request yet (e.g. public/unauthenticated
    // routes) — nothing to check, let JwtAuthGuard handle auth separately.
    const companyId = request.user?.companyId;
    if (!companyId) return true;

    const sub = await this.subscriptions.getWithPlan(companyId);

    if (!isSubscriptionUsable(sub)) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_SUSPENDED',
        message:
          'This account is suspended due to a lapsed subscription. Please renew to restore access.',
      });
    }

    return true;
  }
}
