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
import { CREDITS_PER_API_CALL } from 'src/domains/iam/api-keys/api-limits';
import { planHasFeature } from 'src/channels/admin/common/guards/plan-features.map';
import { isSubscriptionUsable } from 'src/channels/admin/common/guards/subscription-status.util';

/**
 * Meters external API usage. Runs AFTER ApiKeyGuard (needs req.companyId):
 * 1. plan must be Growth+ with a usable subscription
 * 2. each call debits credits from the company balance — the balance itself
 *    is the usage limit; no separate monthly quota
 */
@Injectable()
export class ApiConsumptionGuard implements CanActivate {
  constructor(
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly credits: CreditService,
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

    try {
      const { balance } = await this.credits.debit(
        companyId,
        CREDITS_PER_API_CALL,
        'api',
        'api-call',
        req.apiKey?.id ?? 'unknown',
      );
      res.header('X-Credits-Remaining', String(balance));
    } catch (error: any) {
      // Only an actual empty balance is 402 — anything else (DB errors,
      // missing enum value, etc.) must surface as a real 500, not be
      // silently blamed on the merchant's credits
      const message: string = error?.message ?? '';
      if (
        message.includes('Insufficient credits') ||
        message.includes('No credit balance')
      ) {
        throw new HttpException(
          {
            code: 'INSUFFICIENT_CREDITS',
            message:
              'Insufficient credits to make API calls. Top up your credit balance.',
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      throw error;
    }

    return true;
  }
}
