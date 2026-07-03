import { PlanFeatureKey } from '../decorator/require-plan-feature.decorator';
import { ENTERPRISE_PLAN_NAME } from "../../../../domains/subscriptions/plan-tier";
type PlanName = 'Free' | 'Starter' | 'Growth' | 'Pro' | typeof ENTERPRISE_PLAN_NAME;
export declare const FEATURE_MIN_PLAN: Record<PlanFeatureKey, PlanName>;
export declare function planHasFeature(planName: string, feature: PlanFeatureKey): boolean;
export {};
