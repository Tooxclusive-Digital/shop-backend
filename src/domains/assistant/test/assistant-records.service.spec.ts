// The records tools reach payment links, which use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

import {
  AssistantRecordsService,
  RECORD_TOOL_PERMISSIONS,
  RECORD_TOOL_SCHEMAS,
} from 'src/domains/assistant/services/assistant-records.service';
import { canUseTool } from 'src/domains/assistant/services/assistant-tool-access';

const COMPANY = 'company-1';
const STORE = 'store-1';
const USER = 'user-1';

/** A drizzle-ish chain whose execute() hands back the next queued result. */
function makeDb(results: unknown[][]) {
  const chain: Record<string, jest.Mock> = {};
  for (const m of [
    'select',
    'from',
    'where',
    'limit',
    'orderBy',
    'leftJoin',
    'groupBy',
  ]) {
    chain[m] = jest.fn(() => chain);
  }
  chain.execute = jest.fn(() => Promise.resolve(results.shift() ?? []));
  return chain;
}

function build(
  overrides: Record<string, unknown> = {},
  dbResults: unknown[][] = [],
) {
  const deps = {
    db: makeDb(dbResults),
    orders: {
      listOrders: jest.fn().mockResolvedValue({ rows: [], count: 0 }),
      getOrder: jest.fn(),
      getStatusCounts: jest.fn().mockResolvedValue({ paid: 2 }),
    },
    dispatches: { listDispatches: jest.fn().mockResolvedValue([]) },
    adminCustomers: {
      listPeople: jest.fn().mockResolvedValue({ rows: [], count: 0 }),
      getCustomer: jest.fn().mockResolvedValue({}),
    },
    customerSummary: { summary: jest.fn() },
    quotes: {
      findAll: jest.fn().mockResolvedValue({ rows: [], count: 0 }),
      getStatusCounts: jest.fn().mockResolvedValue({}),
    },
    appointments: { list: jest.fn().mockResolvedValue([]) },
    reviews: {
      listReviews: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      statusCounts: jest.fn().mockResolvedValue({}),
    },
    paymentLinks: { list: jest.fn().mockResolvedValue([]) },
    mail: { listContactMessages: jest.fn().mockResolvedValue({ data: [] }) },
    followUps: { list: jest.fn().mockResolvedValue({ followUps: [] }) },
    wallet: { overview: jest.fn().mockResolvedValue({}) },
    companySettings: { getPluginsWithUsage: jest.fn().mockResolvedValue([]) },
    websiteAnalytics: {
      overview: jest.fn().mockResolvedValue({ visits: '120' }),
      topPages: jest.fn().mockResolvedValue([{ path: '/', pageViews: '80' }]),
      trafficSources: jest.fn().mockResolvedValue([]),
      conversionFunnel: jest.fn().mockResolvedValue({}),
      live: jest.fn().mockResolvedValue({ visitorsNow: 3 }),
    },
    ...overrides,
  };
  const service = new AssistantRecordsService(
    deps.db as never,
    deps.orders as never,
    deps.dispatches as never,
    deps.adminCustomers as never,
    deps.customerSummary as never,
    deps.quotes as never,
    deps.appointments as never,
    deps.reviews as never,
    deps.paymentLinks as never,
    deps.mail as never,
    deps.followUps as never,
    deps.wallet as never,
    deps.companySettings as never,
    deps.websiteAnalytics as never,
  );
  return { service, deps };
}

const helpers = (plan: Record<string, boolean> = {}) => ({
  range: () => ({
    from: new Date('2026-11-01T00:00:00Z'),
    to: new Date('2026-11-17T00:00:00Z'),
  }),
  planAllows: (feature: string) => Promise.resolve(plan[feature] ?? true),
});
const range = helpers();

describe('AssistantRecordsService', () => {
  describe('orders follow the Orders page location rule', () => {
    it('limits a person without every location to their own', async () => {
      const { service, deps } = build();
      await service.run(
        'find_orders',
        {},
        {
          companyId: COMPANY,
          storeId: STORE,
          userId: USER,
          permissions: ['orders.read'],
        },
        range,
      );
      expect(deps.orders.listOrders).toHaveBeenCalledWith(
        COMPANY,
        expect.objectContaining({ storeId: STORE }),
        { userId: USER },
      );
    });

    it('shows every location to someone who may see them all', async () => {
      const { service, deps } = build();
      await service.run(
        'get_order_status_counts',
        {},
        {
          companyId: COMPANY,
          storeId: STORE,
          userId: USER,
          permissions: ['orders.read', 'locations.all'],
        },
        range,
      );
      expect(deps.orders.getStatusCounts).toHaveBeenCalledWith(
        COMPANY,
        STORE,
        null,
      );
    });

    it('sees no orders when the turn names nobody', async () => {
      const { service, deps } = build();
      await service.run(
        'find_orders',
        {},
        { companyId: COMPANY, storeId: STORE },
        range,
      );
      const scope = deps.orders.listOrders.mock.calls[0][2];
      expect(scope).not.toBeNull();
      expect(scope.userId).not.toBe(USER);
    });
  });

  it('finds orders for a customer by name', async () => {
    const { service, deps } = build({
      adminCustomers: {
        listPeople: jest.fn().mockResolvedValue({
          rows: [{ id: 'cust-1', displayName: 'Ada Obi' }],
          count: 1,
        }),
        getCustomer: jest.fn(),
      },
    });
    const result = (await service.run(
      'find_orders',
      { customer: 'Ada' },
      { companyId: COMPANY, storeId: STORE, userId: USER },
      range,
    )) as Record<string, unknown>;
    expect(deps.orders.listOrders).toHaveBeenCalledWith(
      COMPANY,
      expect.objectContaining({ customerId: 'cust-1' }),
      expect.anything(),
    );
    expect(result.customer).toBe('Ada Obi');
  });

  it('gives the profile when a customer search finds exactly one person', async () => {
    const { service, deps } = build({}, [[{ id: 'cust-1' }]]);
    deps.adminCustomers.listPeople.mockResolvedValue({
      rows: [{ id: 'cust-1', displayName: 'Cedar Court Hotel' }],
      count: 1,
    });
    deps.customerSummary.summary.mockResolvedValue({
      orders: null,
      invoices: null,
      payments: null,
    });
    const result = (await service.run(
      'find_customers',
      { search: 'Cedar' },
      { companyId: COMPANY, storeId: STORE, userId: USER },
      range,
    )) as { profile: Record<string, unknown> };
    expect(result.profile).toMatchObject({ found: true, id: 'cust-1' });
  });

  it('picks the order whose number matches exactly, not one that contains it', async () => {
    const { service, deps } = build();
    deps.orders.listOrders.mockResolvedValue({
      rows: [
        { id: 'o-2', orderNumber: 'ORD-010430' },
        { id: 'o-1', orderNumber: 'ORD-001043' },
      ],
      count: 2,
    });
    deps.orders.getOrder.mockResolvedValue({
      id: 'o-1',
      orderNumber: 'ORD-001043',
      total: '12500.00',
      items: [
        {
          name: 'Lamp',
          quantity: 1,
          unitPrice: '12500.00',
          lineTotal: '12500.00',
        },
      ],
      events: [],
      customer: null,
    });
    const result = (await service.run(
      'get_order',
      { orderNumber: '#1043' },
      { companyId: COMPANY, storeId: STORE, userId: USER },
      range,
    )) as Record<string, unknown>;
    expect(deps.orders.getOrder).toHaveBeenCalledWith(COMPANY, 'o-1', {
      userId: USER,
    });
    // Order totals are naira in a numeric column: as-is, as numbers.
    expect(result.total).toBe(12500);
    expect(result.link).toBe('/sales/orders/o-1');
  });

  describe('amounts come out in currency, table by table', () => {
    it('converts the customer summary from kobo', async () => {
      const { service, deps } = build({}, [[{ id: 'cust-1' }]]);
      deps.customerSummary.summary.mockResolvedValue({
        orders: {
          count: 2,
          spentMinor: 9_500_000,
          avgOrderMinor: 4_750_000,
          recent: [{ id: 'o-1', orderNumber: 'ORD-1', totalMinor: 4_750_000 }],
          channels: [],
          topProducts: [],
        },
        invoices: { openCount: 1, owesMinor: 125_000 },
        payments: { recent: [] },
      });
      const result = (await service.run(
        'get_customer',
        { customerId: 'cust-1' },
        { companyId: COMPANY, storeId: STORE, userId: USER },
        range,
      )) as {
        orders: Record<string, unknown>;
        invoices: Record<string, unknown>;
      };
      expect(result.orders.spent).toBe(95_000);
      expect(result.orders.averageOrder).toBe(47_500);
      expect(result.invoices.owes).toBe(1_250);
    });

    it('leaves quote totals alone: they are stored in naira', async () => {
      const { service, deps } = build();
      deps.quotes.findAll.mockResolvedValue({
        rows: [{ id: 'q-1', quoteNumber: 'QT-1', totalMinor: '300000' }],
        count: 1,
      });
      const result = (await service.run(
        'get_quotes',
        {},
        { companyId: COMPANY, storeId: STORE },
        range,
      )) as { quotes: Record<string, unknown>[] };
      expect(result.quotes[0].total).toBe(300_000);
    });

    it('converts payment links and booking prices from kobo', async () => {
      const { service, deps } = build();
      deps.paymentLinks.list.mockResolvedValue([
        { title: 'Deposit', amountMinor: 500_000 },
      ]);
      const links = (await service.run(
        'get_payment_links',
        {},
        { companyId: COMPANY, storeId: STORE },
        range,
      )) as { paymentLinks: Record<string, unknown>[] };
      expect(links.paymentLinks[0].amount).toBe(5_000);

      deps.appointments.list.mockResolvedValue([
        { priceMinor: 2_500_000, status: 'confirmed' },
      ]);
      const bookings = (await service.run(
        'get_appointments',
        {},
        { companyId: COMPANY, storeId: STORE },
        range,
      )) as { appointments: Record<string, unknown>[] };
      expect(bookings.appointments[0].price).toBe(25_000);
    });

    it('converts every wallet amount and drops the Minor names', async () => {
      const { service, deps } = build();
      deps.wallet.overview.mockResolvedValue({
        balances: { heldMinor: 1_000_000, paidMinor: 50_000 },
        entries: [{ amountMinor: 250_000, status: 'held' }],
      });
      const result = (await service.run(
        'get_payout_wallet',
        {},
        { companyId: COMPANY, storeId: STORE },
        range,
      )) as {
        balances: Record<string, unknown>;
        entries: Record<string, unknown>[];
      };
      expect(result.balances).toEqual({ held: 10_000, paid: 500 });
      expect(result.entries[0]).toEqual({ amount: 2_500, status: 'held' });
    });
  });

  describe('website traffic follows the Analytics plan rule', () => {
    it('gives the headline numbers on basic analytics and says what needs more', async () => {
      const { service, deps } = build();
      const result = (await service.run(
        'get_website_traffic',
        {},
        { companyId: COMPANY, storeId: STORE },
        helpers({ analyticsBasic: true, analyticsDeep: false }),
      )) as Record<string, unknown>;
      expect(result.overview).toEqual({ visits: 120 });
      expect(result.top_pages).toBe('Needs a plan with full analytics.');
      expect(deps.websiteAnalytics.topPages).not.toHaveBeenCalled();
    });

    it('refuses without website analytics on the plan', async () => {
      const { service } = build();
      const result = (await service.run(
        'get_website_traffic',
        {},
        { companyId: COMPANY, storeId: STORE },
        helpers({ analyticsBasic: false, analyticsDeep: false }),
      )) as Record<string, unknown>;
      expect(result.error).toEqual(expect.any(String));
    });
  });

  it('adds up fulfilled sales per location, biggest first', async () => {
    const { service } = build({}, [
      [
        {
          location: 'Lekki showroom',
          type: 'warehouse',
          orders: 2,
          revenue: '150000.00',
        },
        {
          location: 'Ikeja shop',
          type: 'store',
          orders: 5,
          revenue: '480000.00',
        },
      ],
    ]);
    const result = (await service.run(
      'get_sales_by_location',
      { range: '30d' },
      { companyId: COMPANY, storeId: STORE },
      range,
    )) as {
      total: Record<string, number>;
      locations: Record<string, unknown>[];
    };
    expect(result.locations[0]).toMatchObject({
      location: 'Ikeja shop',
      revenue: 480000,
    });
    expect(result.total).toEqual({ orders: 7, revenue: 630000 });
  });

  it('gives every record tool a page permission (or none) and a schema', () => {
    const names = RECORD_TOOL_SCHEMAS.map((t) =>
      t.type === 'function' ? t.function.name : '',
    );
    expect(names.sort()).toEqual(Object.keys(RECORD_TOOL_PERMISSIONS).sort());
    for (const [name, permission] of Object.entries(RECORD_TOOL_PERMISSIONS)) {
      expect(canUseTool(name, permission ? [permission] : [])).toBe(true);
      if (permission) expect(canUseTool(name, [])).toBe(false);
    }
  });
});
