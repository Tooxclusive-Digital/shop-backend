import { SetMetadata } from '@nestjs/common';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';

export type { PlanFeatureKey };

export const PLAN_FEATURE_KEY = 'planFeature';
export const RequirePlanFeature = (feature: PlanFeatureKey) =>
  SetMetadata(PLAN_FEATURE_KEY, feature);
