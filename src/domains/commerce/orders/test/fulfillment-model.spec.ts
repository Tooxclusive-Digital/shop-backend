import { ENTERPRISE_PLAN_NAME } from 'src/domains/subscriptions/plan-tier';
import { effectiveFulfillmentModel } from '../fulfillment-model';

describe('effectiveFulfillmentModel', () => {
  it('lets Enterprise pick payment first or stock first', () => {
    expect(
      effectiveFulfillmentModel(ENTERPRISE_PLAN_NAME, 'payment_first'),
    ).toBe('payment_first');
    expect(effectiveFulfillmentModel(ENTERPRISE_PLAN_NAME, 'stock_first')).toBe(
      'stock_first',
    );
  });

  it('defaults to stock first when Enterprise picks nothing', () => {
    expect(effectiveFulfillmentModel(ENTERPRISE_PLAN_NAME, undefined)).toBe(
      'stock_first',
    );
  });

  it('keeps every other plan on stock first, quote conversions included', () => {
    for (const plan of ['Starter', 'Pro', null, undefined]) {
      expect(effectiveFulfillmentModel(plan, 'payment_first')).toBe(
        'stock_first',
      );
    }
  });
});
