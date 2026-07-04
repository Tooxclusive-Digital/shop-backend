import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import {
  PLAN_FEATURE_KEY,
  PlanFeatureKey,
} from '../decorator/require-plan-feature.decorator';
import { FEATURE_MIN_PLAN, planHasFeature } from './plan-features.map';
import { AuthenticatedRequest } from '../types/custom-request.interface';

@Injectable()
export class PlanGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptions: CompanySubscriptionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<PlanFeatureKey>(
      PLAN_FEATURE_KEY,
      [context.getHandler(), context.getClass()],
    );

    // No feature required — pass through
    if (!feature) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const companyId = request.user?.companyId;
    if (!companyId) throw new ForbiddenException('No company on request.');

    await this.assertFeature(companyId, feature);
    return true;
  }

  /**
   * Same check as canActivate(), exposed for routes that are shared by
   * gated and ungated flows (e.g. one endpoint that creates both a regular
   * product and — only when the request asks for it — a bundle), where the
   * feature can't be determined declaratively via a route-level decorator.
   */
  async assertFeature(
    companyId: string,
    feature: PlanFeatureKey,
  ): Promise<void> {
    const sub = await this.subscriptions.getWithPlan(companyId);

    const isActiveOrTrialing =
      sub && ['active', 'trialing'].includes(sub.status);

    const isInGracePeriod =
      sub &&
      sub.currentPeriodEnd &&
      Date.now() - new Date(sub.currentPeriodEnd).getTime() <=
        10 * 24 * 60 * 60 * 1000;

    if (!isActiveOrTrialing && !isInGracePeriod) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_INACTIVE',
        message: 'No active subscription.',
      });
    }

    // Trial gets everything
    if (sub.status === 'trialing') return;

    const planName = sub.plan?.name;

    if (!planHasFeature(planName, feature)) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT',
        feature,
        currentPlan: planName,
        requiredPlan: FEATURE_MIN_PLAN[feature],
        message: `Your ${planName} plan does not include ${feature}. Upgrade to ${FEATURE_MIN_PLAN[feature]} or higher.`,
      });
    }
  }
}
