import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { PaystackPayoutsService } from '../paystack-payouts.service';

process.env.PAYSTACK_PLATFORM_SECRET_KEY = 'sk_test_platform';

const settlement = (over: Record<string, unknown> = {}) => ({
  id: 9001,
  status: 'success',
  currency: 'NGN',
  total_processed: 150000,
  total_fees: 3750,
  total_amount: 146250,
  effective_amount: 146250,
  deductions: null,
  settlement_date: '2026-10-05T00:00:00.000Z',
  subaccount: { subaccount_code: 'ACCT_mine' },
  ...over,
});

const txn = (over: Record<string, unknown> = {}) => ({
  reference: 'ORD-000169',
  amount: 150000,
  fees: 2250,
  fees_split: { integration: 1500, subaccount: 146250 },
  channel: 'bank_transfer',
  paid_at: '2026-10-03T07:31:00.000Z',
  subaccount: { subaccount_code: 'ACCT_mine' },
  ...over,
});

describe('PaystackPayoutsService', () => {
  let http: { get: jest.Mock };
  let subaccounts: { usesSubaccount: jest.Mock };
  let dbResults: unknown[][];
  let routes: Record<string, (params: any) => any>;
  let service: PaystackPayoutsService;

  beforeEach(() => {
    dbResults = [];
    routes = {};
    const db: any = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      leftJoin: jest.fn(() => db),
      where: jest.fn(() => db),
      execute: jest.fn(() => Promise.resolve(dbResults.shift() ?? [])),
    };
    http = {
      get: jest.fn((url: string, opts: { params: any }) => {
        const path = url.replace('https://api.paystack.co', '');
        const handler = routes[path];
        if (!handler) throw new Error(`unexpected Paystack call ${path}`);
        const result = handler(opts.params);
        return result instanceof Error
          ? throwError(() => result)
          : of({ data: result });
      }),
    };
    subaccounts = { usesSubaccount: jest.fn().mockResolvedValue(true) };
    const cache = {
      getOrSetCache: jest.fn((_key: string, load: () => unknown) => load()),
    };

    service = new PaystackPayoutsService(
      db,
      http as any,
      cache as any,
      subaccounts as any,
    );
  });

  const noTransactions = () => ({ data: [], meta: { pageCount: 1 } });

  const settlementCalls = () =>
    http.get.mock.calls
      .filter(([url]) => url.endsWith('/settlement'))
      .map(([, opts]) => opts.params);

  describe('list', () => {
    it('is unavailable for merchants on their own Paystack keys, without calling Paystack', async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);

      await expect(service.list('company-1', {})).resolves.toEqual({
        available: false,
        reason: 'own_keys',
      });
      expect(http.get).not.toHaveBeenCalled();
    });

    it('is unavailable when the company has never had a payout account', async () => {
      dbResults = [[]];

      await expect(service.list('company-1', {})).resolves.toEqual({
        available: false,
        reason: 'not_connected',
      });
      expect(http.get).not.toHaveBeenCalled();
    });

    it('filters Paystack by the numeric subaccount id and maps the payout', async () => {
      dbResults = [[{ code: 'ACCT_mine' }]];
      routes['/subaccount/ACCT_mine'] = () => ({ data: { id: 2239157 } });
      routes['/settlement'] = () => ({
        data: [settlement()],
        meta: { pageCount: 1 },
      });
      routes['/settlement/9001/transactions'] = () => ({
        data: [txn()],
        meta: { pageCount: 1 },
      });

      const result = await service.list('company-1', {
        from: '2026-10-01',
        to: '2026-10-31',
        status: 'success',
      });

      expect(settlementCalls()).toEqual([
        expect.objectContaining({
          subaccount: 2239157,
          from: '2026-10-01',
          to: '2026-11-01',
          status: 'success',
          page: 1,
        }),
      ]);
      expect(result).toEqual({
        available: true,
        from: '2026-10-01',
        to: '2026-10-31',
        payouts: [
          {
            id: 9001,
            status: 'success',
            currency: 'NGN',
            settlementDate: '2026-10-05T00:00:00.000Z',
            salesMinor: 150000,
            feesMinor: 3750,
            paidOutMinor: 146250,
            deductionsMinor: null,
          },
        ],
      });
    });

    it('covers every account the company ever settled to, newest payout first', async () => {
      dbResults = [[{ code: 'ACCT_old' }, { code: 'ACCT_new' }]];
      routes['/subaccount/ACCT_old'] = () => ({ data: { id: 1 } });
      routes['/subaccount/ACCT_new'] = () => ({ data: { id: 2 } });
      routes['/settlement'] = (p) => ({
        data:
          p.subaccount === 1
            ? [
                settlement({
                  id: 1,
                  settlement_date: '2026-09-01T00:00:00.000Z',
                  subaccount: { subaccount_code: 'ACCT_old' },
                }),
              ]
            : [
                settlement({
                  id: 2,
                  settlement_date: '2026-10-01T00:00:00.000Z',
                  subaccount: { subaccount_code: 'ACCT_new' },
                }),
              ],
        meta: { pageCount: 1 },
      });
      routes['/settlement/1/transactions'] = noTransactions;
      routes['/settlement/2/transactions'] = noTransactions;

      const result = await service.list('company-1', {});

      expect(result.available && result.payouts.map((p) => p.id)).toEqual([
        2, 1,
      ]);
    });

    it('reads every page Paystack reports', async () => {
      dbResults = [[{ code: 'ACCT_mine' }]];
      routes['/subaccount/ACCT_mine'] = () => ({ data: { id: 7 } });
      routes['/settlement'] = (p) => ({
        data: [settlement({ id: p.page })],
        meta: { pageCount: 2 },
      });
      routes['/settlement/1/transactions'] = noTransactions;
      routes['/settlement/2/transactions'] = noTransactions;

      const result = await service.list('company-1', {});

      expect(settlementCalls().map((p) => p.page)).toEqual([1, 2]);
      expect(result.available && result.payouts).toHaveLength(2);
    });

    // The real settlement pair from 4 Oct 2026: asked for the merchant's
    // subaccount, Paystack also returned SalesCenta's own settlement, and
    // both carry the whole batch's total_processed.
    it("drops SalesCenta's own and other merchants' settlements, and counts sales and fees from the merchant's own payments", async () => {
      dbResults = [[{ code: 'ACCT_mine' }], []];
      routes['/subaccount/ACCT_mine'] = () => ({ data: { id: 7 } });
      routes['/settlement'] = () => ({
        data: [
          settlement({
            id: 11967278,
            total_processed: 864000,
            total_fees: 22960,
            total_amount: 694790,
            effective_amount: 694790,
            settlement_date: '2026-10-04T00:00:00.000Z',
            subaccount: null,
          }),
          settlement({
            id: 11967279,
            total_processed: 864000,
            total_fees: 0,
            total_amount: 146250,
            effective_amount: 146250,
            settlement_date: '2026-10-04T00:00:00.000Z',
          }),
          settlement({
            id: 555,
            subaccount: { subaccount_code: 'ACCT_someone_else' },
          }),
        ],
        meta: { pageCount: 1 },
      });
      routes['/settlement/11967279/transactions'] = () => ({
        data: [txn()],
        meta: { pageCount: 1 },
      });

      const result = await service.list('company-1', {});

      expect(result.available && result.payouts).toEqual([
        expect.objectContaining({
          id: 11967279,
          salesMinor: 150000,
          feesMinor: 3750,
          paidOutMinor: 146250,
        }),
      ]);
      expect(http.get.mock.calls.map(([url]) => url)).not.toContainEqual(
        expect.stringContaining('/settlement/11967278/transactions'),
      );
    });

    it('reports a Paystack failure as a gateway error', async () => {
      dbResults = [[{ code: 'ACCT_mine' }]];
      routes['/subaccount/ACCT_mine'] = () => new Error('timeout');

      await expect(service.list('company-1', {})).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });
  });

  describe('get', () => {
    beforeEach(() => {
      routes['/subaccount/ACCT_mine'] = () => ({ data: { id: 7 } });
    });

    it("refuses a payout that isn't in this company's own list, without reading its payments", async () => {
      dbResults = [[{ code: 'ACCT_mine' }]];
      routes['/settlement'] = () => ({ data: [], meta: { pageCount: 1 } });

      await expect(
        service.get('company-1', 9001, '2026-10-05'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(http.get.mock.calls.map(([url]) => url)).not.toContainEqual(
        expect.stringContaining('/transactions'),
      );
    });

    it('looks the payout up in a window around its date', async () => {
      dbResults = [[{ code: 'ACCT_mine' }], []];
      routes['/settlement'] = () => ({
        data: [settlement()],
        meta: { pageCount: 1 },
      });
      routes['/settlement/9001/transactions'] = () => ({
        data: [],
        meta: { pageCount: 1 },
      });

      await service.get('company-1', 9001, '2026-10-05');

      expect(settlementCalls()[0]).toEqual(
        expect.objectContaining({
          subaccount: 7,
          from: '2026-10-04',
          to: '2026-10-07',
        }),
      );
    });

    it("prefers our recorded split, falls back to Paystack's, and drops rows that aren't the merchant's", async () => {
      dbResults = [
        [{ code: 'ACCT_mine' }],
        [
          {
            reference: 'ORD-000169',
            platformFeeMinor: 1500,
            gatewayFeeMinor: 2250,
            merchantSettledMinor: 146250,
            orderId: 'order-169',
            orderNumber: 'ORD-000169',
          },
        ],
      ];
      routes['/settlement'] = () => ({
        data: [settlement()],
        meta: { pageCount: 1 },
      });
      routes['/settlement/9001/transactions'] = () => ({
        data: [
          txn(),
          txn({
            reference: 'ORD-000170',
            amount: 100000,
            fees: 1500,
            fees_split: { integration: 1000, subaccount: 97500 },
          }),
          txn({
            reference: 'ORD-999',
            subaccount: { subaccount_code: 'ACCT_someone_else' },
          }),
          // SalesCenta's own charge in the same batch: no subaccount.
          txn({ reference: 'SUB-123', subaccount: null }),
        ],
        meta: { pageCount: 1 },
      });

      const result = await service.get('company-1', 9001, '2026-10-05');

      expect(result.available && result.transactions).toEqual([
        {
          reference: 'ORD-000169',
          paidAt: '2026-10-03T07:31:00.000Z',
          channel: 'bank_transfer',
          amountMinor: 150000,
          paystackFeeMinor: 2250,
          platformFeeMinor: 1500,
          merchantMinor: 146250,
          orderId: 'order-169',
          orderNumber: 'ORD-000169',
        },
        {
          reference: 'ORD-000170',
          paidAt: '2026-10-03T07:31:00.000Z',
          channel: 'bank_transfer',
          amountMinor: 100000,
          paystackFeeMinor: 1500,
          platformFeeMinor: 1000,
          merchantMinor: 97500,
          orderId: null,
          orderNumber: null,
        },
      ]);
    });
  });

  describe('pending', () => {
    const ourPayment = (over: Record<string, unknown> = {}) => ({
      reference: 'ORD-000169',
      currency: 'NGN',
      amountMinor: 150000,
      platformFeeMinor: 1500,
      gatewayFeeMinor: 2250,
      merchantSettledMinor: 146250,
      receivedAt: new Date('2026-10-03T07:31:00.000Z'),
      meta: { channel: 'bank_transfer' },
      orderId: 'order-169',
      orderNumber: 'ORD-000169',
      ...over,
    });

    beforeEach(() => {
      routes['/subaccount/ACCT_mine'] = () => ({ data: { id: 7 } });
    });

    it('passes through merchants on their own Paystack keys', async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);

      await expect(service.pending('company-1')).resolves.toEqual({
        available: false,
        reason: 'own_keys',
      });
    });

    it('treats every recent split payment as waiting before the first payout', async () => {
      dbResults = [[{ code: 'ACCT_mine' }], [ourPayment()]];
      routes['/settlement'] = () => ({ data: [], meta: { pageCount: 1 } });

      const result = await service.pending('company-1');

      expect(result).toEqual({
        available: true,
        currency: 'NGN',
        totalMinor: 146250,
        transactions: [
          {
            reference: 'ORD-000169',
            paidAt: '2026-10-03T07:31:00.000Z',
            channel: 'bank_transfer',
            amountMinor: 150000,
            paystackFeeMinor: 2250,
            platformFeeMinor: 1500,
            merchantMinor: 146250,
            orderId: 'order-169',
            orderNumber: 'ORD-000169',
          },
        ],
      });
    });

    it('leaves out payments already inside a recent payout, checking only payouts near the last one', async () => {
      dbResults = [
        [{ code: 'ACCT_mine' }],
        [
          ourPayment(),
          ourPayment({
            reference: 'ORD-000170',
            merchantSettledMinor: 97500,
            receivedAt: new Date('2026-10-05T12:00:00.000Z'),
          }),
        ],
      ];
      routes['/settlement'] = () => ({
        data: [
          settlement({ id: 9001, settlement_date: '2026-10-05T00:00:00.000Z' }),
          settlement({ id: 8000, settlement_date: '2026-09-20T00:00:00.000Z' }),
        ],
        meta: { pageCount: 1 },
      });
      routes['/settlement/9001/transactions'] = () => ({
        data: [txn({ reference: 'ORD-000169' })],
        meta: { pageCount: 1 },
      });

      const result = await service.pending('company-1');

      expect(
        result.available && result.transactions.map((t) => t.reference),
      ).toEqual(['ORD-000170']);
      expect(result.available && result.totalMinor).toBe(97500);
      expect(http.get.mock.calls.map(([url]) => url)).not.toContainEqual(
        expect.stringContaining('/settlement/8000/transactions'),
      );
    });
  });
});
