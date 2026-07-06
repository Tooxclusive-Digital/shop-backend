import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CompanySubscriptionsService } from "../../../../domains/subscriptions/services/company-subscriptions.service";
import { PlanFeatureKey } from '../decorator/require-plan-feature.decorator';
export declare class PlanGuard implements CanActivate {
    private readonly reflector;
    private readonly subscriptions;
    constructor(reflector: Reflector, subscriptions: CompanySubscriptionsService);
    canActivate(context: ExecutionContext): Promise<boolean>;
    assertFeature(companyId: string, feature: PlanFeatureKey): Promise<void>;
}
