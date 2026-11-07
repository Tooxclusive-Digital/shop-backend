/**
 * What each person gets from the Overview summary.
 *
 * The route stays open to every role, and leaves out what someone can't
 * see rather than refusing them: the app's Home calls it and has no
 * handling for a 403, and it already shows a dash for a missing figure.
 */
type Viewer = { role: string; permissions: string[] };

/** Traffic is Marketing's day-to-day work, and it shows no revenue. */
const TRAFFIC_ROLES = ['marketing'];

export function homeSummaryFor<
  T extends {
    currency: string | null;
    grossSalesMinor: number;
    grossSalesDeltaPct: number | null;
    fulfilledOrders: number;
    fulfilledOrdersDeltaPct: number | null;
    aovMinor: number;
    aovDeltaPct: number | null;
    pageViews: number;
    pageViewsDeltaPct: number | null;
    visits: number;
    visitsDeltaPct: number | null;
    recentOrdersCount: number;
    ordersOnHoldCount: number;
    dispatchRequestsCount: number;
    newQuotesCount: number;
  },
>(summary: T, viewer: Viewer) {
  const can = (permission: string) => viewer.permissions.includes(permission);
  const seesSales = can('analytics.read');

  return {
    currency: summary.currency,
    ...(seesSales && {
      grossSalesMinor: summary.grossSalesMinor,
      grossSalesDeltaPct: summary.grossSalesDeltaPct,
      fulfilledOrders: summary.fulfilledOrders,
      fulfilledOrdersDeltaPct: summary.fulfilledOrdersDeltaPct,
      aovMinor: summary.aovMinor,
      aovDeltaPct: summary.aovDeltaPct,
    }),
    ...((seesSales || TRAFFIC_ROLES.includes(viewer.role)) && {
      pageViews: summary.pageViews,
      pageViewsDeltaPct: summary.pageViewsDeltaPct,
      visits: summary.visits,
      visitsDeltaPct: summary.visitsDeltaPct,
    }),
    ...(can('orders.read') && {
      recentOrdersCount: summary.recentOrdersCount,
      ordersOnHoldCount: summary.ordersOnHoldCount,
    }),
    ...(can('inventory.dispatches.read') && {
      dispatchRequestsCount: summary.dispatchRequestsCount,
    }),
    ...(can('quotes.read') && { newQuotesCount: summary.newQuotesCount }),
  };
}
