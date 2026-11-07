/// <reference types="jest" />
import { homeSummaryFor } from '../home-summary-visibility';

const summary = {
  currency: 'NGN',
  grossSalesMinor: 9_492_000_000,
  grossSalesDeltaPct: -0.2,
  fulfilledOrders: 169,
  fulfilledOrdersDeltaPct: 0.32,
  aovMinor: 56_170_000,
  aovDeltaPct: -0.39,
  pageViews: 5429,
  pageViewsDeltaPct: 1.49,
  visits: 1194,
  visitsDeltaPct: 6.1,
  recentOrdersCount: 200,
  ordersOnHoldCount: 3,
  dispatchRequestsCount: 2,
  newQuotesCount: 4,
};

const SALES_FIGURES = ['grossSalesMinor', 'fulfilledOrders', 'aovMinor'];
const TRAFFIC_FIGURES = ['pageViews', 'visits'];

describe('homeSummaryFor', () => {
  it('gives everything to someone with the permissions for it', () => {
    const result = homeSummaryFor(summary, {
      role: 'manager',
      permissions: [
        'analytics.read',
        'orders.read',
        'inventory.dispatches.read',
        'quotes.read',
      ],
    });

    expect(result).toEqual(summary);
  });

  it('keeps sales and traffic from Sales, and leaves their work counts', () => {
    const result = homeSummaryFor(summary, {
      role: 'sales',
      permissions: ['orders.read', 'quotes.read'],
    });

    for (const key of [...SALES_FIGURES, ...TRAFFIC_FIGURES]) {
      expect(result).not.toHaveProperty(key);
    }
    expect(result).toEqual({
      currency: 'NGN',
      recentOrdersCount: 200,
      ordersOnHoldCount: 3,
      newQuotesCount: 4,
    });
  });

  it('gives Marketing traffic but no sales', () => {
    const result = homeSummaryFor(summary, {
      role: 'marketing',
      permissions: ['customers.read'],
    });

    for (const key of SALES_FIGURES) {
      expect(result).not.toHaveProperty(key);
    }
    expect(result).toMatchObject({ pageViews: 5429, visits: 1194 });
    expect(result).not.toHaveProperty('ordersOnHoldCount');
  });

  it('shows dispatch requests only to those who can open them', () => {
    const withIt = homeSummaryFor(summary, {
      role: 'warehouse_staff',
      permissions: ['inventory.dispatches.read'],
    });
    const without = homeSummaryFor(summary, {
      role: 'sales',
      permissions: [],
    });

    expect(withIt).toHaveProperty('dispatchRequestsCount', 2);
    expect(without).not.toHaveProperty('dispatchRequestsCount');
  });
});
