import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';

export type FulfillmentModel = 'stock_first' | 'payment_first';

/**
 * The fulfilment model an order gets. Picking one is an Enterprise
 * feature: payment first (agree and get paid, then procure) or stock
 * first. Every other plan's orders are stock first, quote conversions
 * included, whatever the request says.
 */
export function effectiveFulfillmentModel(
  planName: string | null | undefined,
  requested: FulfillmentModel | null | undefined,
): FulfillmentModel {
  return isEnterprisePlan(planName)
    ? (requested ?? 'stock_first')
    : 'stock_first';
}
