import { summarySections } from '../customer-summary.service';

describe('summarySections', () => {
  it('shows each part only to a role that reads it elsewhere', () => {
    expect(summarySections(['customers.read'])).toEqual({
      orders: false,
      invoices: false,
      payments: false,
      deals: false,
    });
    expect(
      summarySections([
        'customers.read',
        'orders.read',
        'billing.invoices.read',
        'deals.read',
      ]),
    ).toEqual({ orders: true, invoices: true, payments: false, deals: true });
  });

  it('takes either payments permission', () => {
    expect(summarySections(['payments.read']).payments).toBe(true);
    expect(summarySections(['billing.payments.read']).payments).toBe(true);
  });
});
