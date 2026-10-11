import { of } from 'rxjs';
import {
  buildPayout,
  matchByAmount,
  PaystackPayoutsSyncService,
  UnpaidPayment,
} from '../paystack-payouts-sync.service';

process.env.PAYSTACK_PLATFORM_SECRET_KEY = 'sk_test_platform';

// The real pair Paystack returned for 4 Oct 2026: SalesCenta's own settlement
// (no subaccount) and the merchant's, both carrying the whole batch's
// total_processed.
const platformSettlement = {
  id: 11967278,
  status: 'success',
  currency: 'NGN',
  settlement_date: '2026-10-04T00:00:00.000Z',
  total_processed: 864000,
  total_fees: 22960,
  total_amount: 694790,
  effective_amount: 694790,
  subaccount: null,
};
const merchantSettlement = {
  id: 11967279,
  status: 'success',
  currency: 'NGN',
  settlement_date: '2026-10-04T00:00:00.000Z',
  total_processed: 864000,
  total_fees: 0,
  total_amount: 146250,
  effective_amount: 146250,
  deductions: null,
  subaccount: { subaccount_code: 'ACCT_mine', account_number: '0123456789' },
};

const ownPayment = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  gatewayFeeMinor: 2250,
  platformFeeMinor: 1500,
  merchantSettledMinor: 146250,
  ...over,
});

const txn = (over: Record<string, unknown> = {}) => ({
  reference: 'CHK-0123456789ab',
  amount: 150000,
  fees: 2250,
  fees_split: { integration: 1500, subaccount: 146250 },
  channel: 'bank_transfer',
  paid_at: '2026-10-03T07:31:00.000Z',
  subaccount: { subaccount_code: 'ACCT_mine' },
  ...over,
});

describe('buildPayout', () => {
  it("adds up the merchant's own sales and fees, and checks them against what Paystack paid", () => {
    const { payout, items } = buildPayout(
      merchantSettlement,
      [txn()],
      new Map([['CHK-0123456789ab', ownPayment('payment-169')]]),
    );

    expect(payout).toEqual({
      status: 'success',
      currency: 'NGN',
      settlementDate: new Date('2026-10-04T00:00:00.000Z'),
      paidOutMinor: 146250,
      salesMinor: 150000,
      paystackFeeMinor: 2250,
      platformFeeMinor: 1500,
      deductionsMinor: null,
      itemCount: 1,
      unmatchedMinor: 0,
    });
    expect(items).toEqual([
      {
        reference: 'CHK-0123456789ab',
        channel: 'bank_transfer',
        paidAt: new Date('2026-10-03T07:31:00.000Z'),
        amountMinor: 150000,
        paystackFeeMinor: 2250,
        platformFeeMinor: 1500,
        merchantMinor: 146250,
        paymentId: 'payment-169',
      },
    ]);
  });

  it("keeps only the merchant's transactions: their code, or no code but one of their payments", () => {
    const { items } = buildPayout(
      merchantSettlement,
      [
        txn(),
        txn({
          reference: 'CHK-other',
          subaccount: { subaccount_code: 'ACCT_someone_else' },
        }),
        // SalesCenta's own charge: no subaccount, not a merchant payment.
        txn({ reference: 'SUB-123', subaccount: null }),
        // No code on the row, but it is the merchant's payment.
        txn({ reference: 'CHK-no-code', subaccount: {} }),
      ],
      new Map([
        ['CHK-0123456789ab', ownPayment('payment-169')],
        ['CHK-no-code', ownPayment('payment-170')],
      ]),
    );

    expect(items.map((i) => i.reference)).toEqual([
      'CHK-0123456789ab',
      'CHK-no-code',
    ]);
  });

  // What the sync met on 5 Oct 2026: the settlement's transaction list
  // carries no split, so the merchant's share has to come from our payment.
  it("takes fees and the merchant's share from our payment when Paystack's list has no split", () => {
    const { payout, items } = buildPayout(
      merchantSettlement,
      [txn({ fees: undefined, fees_split: undefined, split: undefined })],
      new Map([['CHK-0123456789ab', ownPayment('payment-169')]]),
    );

    expect(items[0]).toMatchObject({
      paystackFeeMinor: 2250,
      platformFeeMinor: 1500,
      merchantMinor: 146250,
    });
    expect(payout.unmatchedMinor).toBe(0);
  });

  it("falls back to Paystack's split when we have no record of the payment", () => {
    const { items } = buildPayout(merchantSettlement, [txn()], new Map());

    expect(items[0]).toMatchObject({
      merchantMinor: 146250,
      paymentId: null,
    });
  });

  it('flags a payout that pays less than its transactions add up to', () => {
    const { payout } = buildPayout(
      { ...merchantSettlement, total_amount: 100000, effective_amount: 100000 },
      [txn()],
      new Map(),
    );

    expect(payout.unmatchedMinor).toBe(100000 - 146250);
  });
});

describe('matchByAmount', () => {
  const unpaid = (
    reference: string,
    merchantSettledMinor: number | null,
  ): UnpaidPayment => ({
    id: `payment-${reference}`,
    reference,
    amountMinor: 0,
    gatewayFeeMinor: null,
    platformFeeMinor: null,
    merchantSettledMinor,
    receivedAt: null,
    channel: null,
  });

  it('takes the shortest run of the oldest payments that adds up exactly', () => {
    const oldestFirst = [
      unpaid('ORD-169', 146250),
      unpaid('ORD-172', 2915000),
      unpaid('ORD-173', 731250),
    ];

    expect(matchByAmount(146250, oldestFirst)?.map((p) => p.reference)).toEqual(
      ['ORD-169'],
    );
    expect(
      matchByAmount(146250 + 2915000, oldestFirst)?.map((p) => p.reference),
    ).toEqual(['ORD-169', 'ORD-172']);
  });

  it("links nothing when the oldest payments don't add up exactly", () => {
    const oldestFirst = [unpaid('ORD-169', 146250), unpaid('ORD-172', 2915000)];

    // Paid less than the oldest payment, or between two running totals.
    expect(matchByAmount(100000, oldestFirst)).toBeNull();
    expect(matchByAmount(1000000, oldestFirst)).toBeNull();
    // More than everything waiting.
    expect(matchByAmount(9999999, oldestFirst)).toBeNull();
  });

  it("won't guess past a payment with no recorded share, or match a zero payout", () => {
    expect(matchByAmount(146250, [unpaid('ORD-x', null)])).toBeNull();
    expect(matchByAmount(0, [])).toBeNull();
  });
});

describe('PaystackPayoutsSyncService.sync', () => {
  let results: unknown[][];
  let inserted: Record<string, unknown>[][];
  let routes: Record<string, (params: any) => any>;
  let http: { get: jest.Mock };
  let service: PaystackPayoutsSyncService;

  beforeEach(() => {
    results = [];
    inserted = [];
    routes = {};
    const db: any = {};
    for (const m of [
      'select',
      'from',
      'where',
      'limit',
      'innerJoin',
      'orderBy',
      'insert',
      'onConflictDoUpdate',
      'onConflictDoNothing',
      'returning',
      'delete',
    ]) {
      db[m] = jest.fn(() => db);
    }
    db.values = jest.fn((rows: any) => {
      inserted.push(Array.isArray(rows) ? rows : [rows]);
      return db;
    });
    db.execute = jest.fn(() => Promise.resolve(results.shift() ?? []));
    db.transaction = jest.fn((fn: (tx: any) => unknown) => fn(db));

    http = {
      get: jest.fn((url: string, opts: { params: any }) => {
        const path = url.replace('https://api.paystack.co', '');
        const handler = routes[path];
        if (!handler) throw new Error(`unexpected Paystack call ${path}`);
        return of({ data: handler(opts.params) });
      }),
    };

    service = new PaystackPayoutsSyncService(db, http as any);
  });

  const paths = () =>
    http.get.mock.calls.map(([url]) =>
      url.replace('https://api.paystack.co', ''),
    );

  it("stores the merchant's settlement and skips SalesCenta's own", async () => {
    results = [
      [{ companyId: 'company-1', code: 'ACCT_mine' }], // merchants' subaccounts
      [{ count: 0 }], // nothing synced yet
      [], // this settlement isn't stored yet
      [{ ...ownPayment('payment-169'), reference: 'CHK-0123456789ab' }], // our payments
      [{ id: 'payout-1' }], // the stored payout
    ];
    routes['/settlement'] = () => ({
      data: [platformSettlement, merchantSettlement],
      meta: { pageCount: 1 },
    });
    routes['/settlement/11967279/transactions'] = () => ({
      data: [txn()],
      meta: { pageCount: 1 },
    });

    const result = await service.sync(new Date('2026-10-05T08:00:00.000Z'));

    expect(result).toEqual({ settlements: 2, stored: 1 });
    expect(paths()).not.toContain('/settlement/11967278/transactions');
    expect(inserted[0][0]).toMatchObject({
      companyId: 'company-1',
      provider: 'paystack',
      providerPayoutId: 11967279,
      subaccountCode: 'ACCT_mine',
      paidOutMinor: 146250,
      salesMinor: 150000,
      unmatchedMinor: 0,
      // The merchant's bank details stay out of the stored copy.
      raw: expect.objectContaining({
        subaccount: { subaccount_code: 'ACCT_mine' },
      }),
    });
    expect(inserted[1]).toEqual([
      expect.objectContaining({
        companyId: 'company-1',
        payoutId: 'payout-1',
        reference: 'CHK-0123456789ab',
        paymentId: 'payment-169',
      }),
    ]);
  });

  it('backfills 90 days on the first run and re-reads 14 after that', async () => {
    routes['/settlement'] = () => ({ data: [], meta: { pageCount: 1 } });

    results = [[{ companyId: 'company-1', code: 'ACCT_mine' }], [{ count: 0 }]];
    await service.sync(new Date('2026-10-05T08:00:00.000Z'));
    results = [[{ companyId: 'company-1', code: 'ACCT_mine' }], [{ count: 3 }]];
    await service.sync(new Date('2026-10-05T20:00:00.000Z'));

    expect(http.get.mock.calls.map(([, opts]) => opts.params)).toEqual([
      expect.objectContaining({ from: '2026-07-07', to: '2026-10-06' }),
      expect.objectContaining({ from: '2026-09-21', to: '2026-10-06' }),
    ]);
  });

  it("doesn't re-read a payout already stored as paid", async () => {
    results = [
      [{ companyId: 'company-1', code: 'ACCT_mine' }],
      [{ count: 1 }],
      [{ status: 'success', unmatchedMinor: 0 }], // stored, paid and adds up
    ];
    routes['/settlement'] = () => ({
      data: [merchantSettlement],
      meta: { pageCount: 1 },
    });

    const result = await service.sync(new Date('2026-10-05T20:00:00.000Z'));

    expect(result).toEqual({ settlements: 1, stored: 0 });
    expect(paths()).toEqual(['/settlement']);
  });

  // What the first live run met on 5 Oct 2026: Paystack listed no
  // transactions for the merchant's settlement at all.
  it('matches a payout by amount when Paystack lists none of its transactions', async () => {
    results = [
      [{ companyId: 'company-1', code: 'ACCT_mine' }],
      [{ count: 1 }],
      [{ status: 'success', unmatchedMinor: 146250 }], // stored, didn't add up
      [
        // Unpaid split payments up to the payout, oldest first.
        {
          ...ownPayment('payment-169'),
          reference: 'CHK-0123456789ab',
          amountMinor: 150000,
          receivedAt: new Date('2026-10-03T07:31:00.000Z'),
          meta: {
            channel: 'bank_transfer',
            raw: { subaccount: { subaccount_code: 'ACCT_mine' } },
          },
        },
        {
          ...ownPayment('payment-other-account', {
            merchantSettledMinor: 50000,
          }),
          reference: 'CHK-old-account',
          amountMinor: 52000,
          receivedAt: new Date('2026-10-03T07:40:00.000Z'),
          // Paid to the merchant's previous subaccount: not this payout's.
          meta: { raw: { subaccount: { subaccount_code: 'ACCT_old' } } },
        },
      ],
      [{ id: 'payout-1' }],
    ];
    routes['/settlement'] = () => ({
      data: [merchantSettlement],
      meta: { pageCount: 1 },
    });
    routes['/settlement/11967279/transactions'] = () => ({
      data: [],
      meta: { pageCount: 1 },
    });

    const result = await service.sync(new Date('2026-10-05T09:14:00.000Z'));

    expect(result).toEqual({ settlements: 1, stored: 1 });
    expect(inserted[0][0]).toMatchObject({
      providerPayoutId: 11967279,
      paidOutMinor: 146250,
      salesMinor: 150000,
      paystackFeeMinor: 2250,
      platformFeeMinor: 1500,
      itemCount: 1,
      unmatchedMinor: 0,
      raw: expect.objectContaining({
        _sync: { matchedBy: 'amount', transactionsListed: 0 },
      }),
    });
    expect(inserted[1]).toEqual([
      expect.objectContaining({
        reference: 'CHK-0123456789ab',
        paymentId: 'payment-169',
        channel: 'bank_transfer',
        merchantMinor: 146250,
      }),
    ]);
  });

  it("re-reads a paid payout that didn't add up", async () => {
    results = [
      [{ companyId: 'company-1', code: 'ACCT_mine' }],
      [{ count: 1 }],
      [{ status: 'success', unmatchedMinor: 146250 }],
      [{ ...ownPayment('payment-169'), reference: 'CHK-0123456789ab' }],
      [{ id: 'payout-1' }],
    ];
    routes['/settlement'] = () => ({
      data: [merchantSettlement],
      meta: { pageCount: 1 },
    });
    routes['/settlement/11967279/transactions'] = () => ({
      data: [txn({ fees_split: undefined })],
      meta: { pageCount: 1 },
    });

    const result = await service.sync(new Date('2026-10-05T20:00:00.000Z'));

    expect(result).toEqual({ settlements: 1, stored: 1 });
    expect(inserted[0][0]).toMatchObject({ unmatchedMinor: 0 });
  });

  it('updates a payout that was still processing', async () => {
    results = [
      [{ companyId: 'company-1', code: 'ACCT_mine' }],
      [{ count: 1 }],
      [{ status: 'processing' }],
      [],
      [{ id: 'payout-1' }],
    ];
    routes['/settlement'] = () => ({
      data: [merchantSettlement],
      meta: { pageCount: 1 },
    });
    routes['/settlement/11967279/transactions'] = () => ({
      data: [txn()],
      meta: { pageCount: 1 },
    });

    const result = await service.sync(new Date('2026-10-05T20:00:00.000Z'));

    expect(result).toEqual({ settlements: 1, stored: 1 });
    expect(inserted[0][0]).toMatchObject({ status: 'success' });
  });

  it("syncs on start when the table is empty or a payout doesn't add up, and otherwise leaves it to the schedule", async () => {
    const run = jest.spyOn(service, 'runSync').mockResolvedValue(undefined);

    results = [[{ stored: 0, unmatched: 0 }]];
    await service.syncOnStart();
    results = [[{ stored: 4, unmatched: 1 }]];
    await service.syncOnStart();
    results = [[{ stored: 4, unmatched: 0 }]];
    await service.syncOnStart();

    expect(run).toHaveBeenCalledTimes(2);
  });

  it("doesn't sync on start outside production", () => {
    const start = jest.spyOn(service, 'syncOnStart');
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      service.onApplicationBootstrap();
    } finally {
      process.env.NODE_ENV = env;
    }

    expect(start).not.toHaveBeenCalled();
  });

  it('does nothing without any merchant on a subaccount', async () => {
    results = [[]];

    await expect(
      service.sync(new Date('2026-10-05T08:00:00.000Z')),
    ).resolves.toEqual({ settlements: 0, stored: 0 });
    expect(http.get).not.toHaveBeenCalled();
  });
});
