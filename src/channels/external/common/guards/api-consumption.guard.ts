import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CreditService } from 'src/domains/credits/credits.service';
import { ApiUsageService } from 'src/domains/iam/api-keys/api-usage.service';
import {
  PLAN_API_MONTHLY_CALLS,
  CREDITS_PER_API_CALL,
} from 'src/domains/iam/api-keys/api-limits';
import { planHasFeature } from 'src/channels/admin/common/guards/plan-features.map';
import { isSubscriptionUsable } from 'src/channels/admin/common/guards/subscription-status.util';

/**
 * Meters external API usage. Runs AFTER ApiKeyGuard (needs req.companyId):
 * 1. plan must be Growth+ with a usable subscription
 * 2. monthly call ceiling per plan (protects the credit balance shared
 *    with email/SMS from a runaway integration)
 * 3. each call debits credits from the company balance
 */
@Injectable()
export class ApiConsumptionGuard implements CanActivate {
  constructor(
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly credits: CreditService,
    private readonly usage: ApiUsageService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const companyId: string = req.companyId;

    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub || !isSubscriptionUsable(sub)) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_INACTIVE',
        message: 'No active subscription.',
      });
    }

    const planName = sub.plan?.name;
    if (!planName || !planHasFeature(planName as any, 'apiAccess')) {
      throw new ForbiddenException({
        code: 'PLAN_UPGRADE_REQUIRED',
        message: 'API access requires the Growth plan or above.',
      });
    }

    const cap = PLAN_API_MONTHLY_CALLS[planName] ?? 0;
    const used = await this.usage.increment(companyId);

    res.header('X-Quota-Limit', String(cap));
    res.header('X-Quota-Remaining', String(Math.max(cap - used, 0)));
    res.header('X-Quota-Period', ApiUsageService.currentPeriod());

    if (used > cap) {
      throw new HttpException(
        {
          code: 'API_QUOTA_EXCEEDED',
          message: `Monthly API call limit of ${cap} reached for your plan.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      await this.credits.debit(
        companyId,
        CREDITS_PER_API_CALL,
        'api',
        'api-call',
        req.apiKey?.id ?? 'unknown',
      );
    } catch {
      throw new HttpException(
        {
          code: 'INSUFFICIENT_CREDITS',
          message:
            'Insufficient credits to make API calls. Top up your credit balance.',
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }

    return true;
  }
}
