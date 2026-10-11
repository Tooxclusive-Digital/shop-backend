import { NotFoundException } from '@nestjs/common';
import { PaystackPayoutsService } from '../paystack-payouts.service';

// The payouts pages read only the payouts / payout_items tables, which the
// sync fills; these check what they read and how it is shaped.
describe('PaystackPayoutsService', () => {
  let dbResults: unknown[][];
  let db: any;
  let subaccounts: { usesSubaccount: jest.Mock };
  let service: PaystackPayoutsService;

  beforeEach(() => {
    dbResults = [];
    db = {};
    for (const m of [
      'select',
      'from',
      'where',
      'leftJoin',
      'innerJoin',
      'orderBy',
      'limit',
    ]) {
      db[m] = jest.fn(() => db);
    }
    db.execute = jest.fn(() => Promise.resolve(dbResults.shift() ?? []));
    subaccounts = { usesSubaccount: jest.fn().mockResolvedValue(true) };
    service = new PaystackPayoutsService(db, subaccounts as any);
  });

  const connected = [{ code: 'ACCT_mine' }];

  const payoutRow = (over: Record<string, unknown> = {}) => ({
    id: 'payout-1',
    companyId: 'company-1',
    provider: 'paystack',
    providerPayoutId: 11967279,
    subaccountCode: 'ACCT_mine',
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
    ...over,
  });

  describe('availability', () => {
    it('is unavailable for merchants on their own Paystack keys', async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);

      await expect(service.list('company-1', {})).resolves.toEqual({
        available: false,
        reason: 'own_keys',
      });
      expect(db.execute).not.toHaveBeenCalled();
    });

    it('is unavailable when the company has never had a payout account', async () => {
      dbResults = [[]];

      await expect(service.pending('company-1')).resolves.toEqual({
        available: false,
        reason: 'not_connected',
      });
    });
  });

  describe('list', () => {
    it("shows Paystack's settlement id, the merchant's own sales and both fees", async () => {
      dbResults = [connected, [payoutRow()]];

      const result = await service.list('company-1', {
        from: '2026-10-01',
        to: '2026-10-31',
      });

      expect(result).toEqual({
        available: true,
        from: '2026-10-01',
        to: '2026-10-31',
        payouts: [
          {
            id: 11967279,
            status: 'success',
            currency: 'NGN',
            settlementDate: '2026-10-04T00:00:00.000Z',
            salesMinor: 150000,
            feesMinor: 3750,
            paidOutMinor: 146250,
            deductionsMinor: null,
          },
        ],
      });
    });

    it('defaults to the 90 days up to today', async () => {
      dbResults = [connected, []];

      const result = await service.list('company-1', { to: '2026-10-05' });

      expect(result).toMatchObject({ from: '2026-07-07', to: '2026-10-05' });
    });
  });

  describe('get', () => {
    it("refuses a payout that isn't this company's", async () => {
      dbResults = [connected, []];

      await expect(service.get('company-1', 11967278)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('lists the payout’s items with their orders', async () => {
      dbResults = [
        connected,
        [payoutRow()],
        [
          {
            reference: 'CHK-0123456789ab',
            paidAt: new Date('2026-10-03T07:31:00.000Z'),
            channel: 'bank_transfer',
            amountMinor: 150000,
            paystackFeeMinor: 2250,
            platformFeeMinor: 1500,
            merchantMinor: 146250,
            orderId: 'order-169',
            orderNumber: 'ORD-000169',
          },
        ],
      ];

      const result = await service.get('company-1', 11967279);

      expect(result).toEqual({
        available: true,
        payout: expect.objectContaining({ id: 11967279, feesMinor: 3750 }),
        transactions: [
          {
            reference: 'CHK-0123456789ab',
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
  });

  describe('pending', () => {
    it("lists the payments not yet in a paid payout, and what they'll pay", async () => {
      dbResults = [
        connected,
        [
          {
            reference: 'CHK-aaaaaaaaaaaa',
            currency: 'NGN',
            amountMinor: 3000000,
            platformFeeMinor: 30000,
            gatewayFeeMinor: 55000,
            merchantSettledMinor: 2915000,
            receivedAt: new Date('2026-10-03T19:40:00.000Z'),
            meta: { channel: 'card' },
            orderId: 'order-172',
            orderNumber: 'ORD-000172',
          },
        ],
      ];

      const result = await service.pending('company-1');

      expect(result).toEqual({
        available: true,
        currency: 'NGN',
        totalMinor: 2915000,
        transactions: [
          {
            reference: 'CHK-aaaaaaaaaaaa',
            paidAt: '2026-10-03T19:40:00.000Z',
            channel: 'card',
            amountMinor: 3000000,
            paystackFeeMinor: 55000,
            platformFeeMinor: 30000,
            merchantMinor: 2915000,
            orderId: 'order-172',
            orderNumber: 'ORD-000172',
          },
        ],
      });
    });

    it('reports nothing waiting as zero', async () => {
      dbResults = [connected, []];

      await expect(service.pending('company-1')).resolves.toEqual({
        available: true,
        currency: 'NGN',
        totalMinor: 0,
        transactions: [],
      });
    });
  });
});
