import { BadRequestException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import {
  PaystackService,
  PaystackTransactionNotFoundException,
} from '../paystack.service';

// Not the public demo: these tests are about real merchants.
const notDemo = { isPublicDemo: async () => false } as any;

// Every split merchant charges on our one Paystack account, so verifying a
// reference only proves it was paid, never that it was paid to this store.
describe('PaystackService — a charge must be paid to the store it settles', () => {
  const originalKey = process.env.PAYSTACK_PLATFORM_SECRET_KEY;
  beforeAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = 'sk_test_platform';
  });
  afterAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = originalKey;
  });

  // Paystack's transaction object for a card checkout paid on store-1.
  const charge = (overrides: Record<string, any> = {}) => ({
    status: 'success',
    reference: 'CHK-d7d55cac541b',
    amount: 25_000 * 100,
    currency: 'NGN',
    fees: 47_500,
    subaccount: { subaccount_code: 'ACCT_mine' },
    metadata: { checkoutId: 'checkout-1', settlementModel: 'subaccount' },
    ...overrides,
  });

  let db: any;
  let subaccounts: { usesSubaccount: jest.Mock; getSubaccountCode: jest.Mock };
  let http: { get: jest.Mock };
  let service: PaystackService;

  beforeEach(() => {
    db = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      where: jest.fn(() => db),
      limit: jest.fn(() => db),
      execute: jest.fn(),
    };
    subaccounts = {
      usesSubaccount: jest.fn().mockResolvedValue(true),
      getSubaccountCode: jest.fn().mockResolvedValue('ACCT_mine'),
    };
    http = { get: jest.fn() };

    service = new PaystackService(db, http as any, subaccounts as any, notDemo);
  });

  describe('assertPaidToCompany', () => {
    it("accepts a charge paid to one of the company's subaccounts", async () => {
      db.execute.mockResolvedValue([{ id: 'bank-1' }]);

      await expect(
        service.assertPaidToCompany('company-1', charge()),
      ).resolves.toBeUndefined();
    });

    it("refuses a charge paid to another merchant's subaccount", async () => {
      db.execute.mockResolvedValue([]);

      await expect(
        service.assertPaidToCompany(
          'company-1',
          charge({ subaccount: { subaccount_code: 'ACCT_someone_else' } }),
        ),
      ).rejects.toThrow('This payment was not made to this store.');
    });

    it('refuses a platform charge that names no subaccount at all', async () => {
      await expect(
        service.assertPaidToCompany('company-1', charge({ subaccount: {} })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.execute).not.toHaveBeenCalled();
    });

    it('trusts an own-keys merchant, whose charges were verified on their own account', async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);

      await expect(
        service.assertPaidToCompany('company-1', charge({ subaccount: {} })),
      ).resolves.toBeUndefined();
      expect(db.execute).not.toHaveBeenCalled();
    });
  });

  describe('verifyTransaction', () => {
    beforeEach(() => {
      db.execute.mockResolvedValue([{ isEnabled: true, config: {} }]); // the store's Paystack method
    });

    it('maps a paid charge', async () => {
      http.get.mockReturnValue(of({ data: { status: true, data: charge() } }));

      await expect(
        service.verifyTransaction('company-1', 'store-1', 'CHK-d7d55cac541b'),
      ).resolves.toMatchObject({
        verified: true,
        reference: 'CHK-d7d55cac541b',
        amount: 25_000,
        currency: 'NGN',
      });
    });

    it.each([400, 404])(
      "answers a reference Paystack doesn't know (%s) as not found, not a server error",
      async (status) => {
        http.get.mockReturnValue(
          throwError(() => ({
            isAxiosError: true,
            response: {
              status,
              data: { message: 'Transaction reference not found' },
            },
          })),
        );

        await expect(
          service.verifyTransaction('company-1', 'store-1', 'nope'),
        ).rejects.toBeInstanceOf(PaystackTransactionNotFoundException);
      },
    );

    it('still confirms a payment after the store stopped payouts', async () => {
      subaccounts.getSubaccountCode.mockResolvedValue(null);
      http.get.mockReturnValue(of({ data: { status: true, data: charge() } }));

      await expect(
        service.verifyTransaction('company-1', 'store-1', 'CHK-d7d55cac541b'),
      ).resolves.toMatchObject({ verified: true });
      // Asked with our own key, the account the payment was made on.
      expect(http.get.mock.calls[0][1].headers.Authorization).toBe(
        'Bearer sk_test_platform',
      );
    });

    it("still confirms an own-keys merchant's payment after they switched Paystack off", async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);
      db.execute.mockResolvedValue([
        { isEnabled: false, config: { secretKey: 'sk_test_merchant' } },
      ]);
      http.get.mockReturnValue(of({ data: { status: true, data: charge() } }));

      await expect(
        service.verifyTransaction('company-1', 'store-1', 'CHK-d7d55cac541b'),
      ).resolves.toMatchObject({ verified: true });
      expect(http.get.mock.calls[0][1].headers.Authorization).toBe(
        'Bearer sk_test_merchant',
      );
    });

    it('lets any other Paystack failure through', async () => {
      http.get.mockReturnValue(
        throwError(() => ({ isAxiosError: true, response: { status: 502 } })),
      );

      await expect(
        service.verifyTransaction('company-1', 'store-1', 'ref'),
      ).rejects.toMatchObject({ response: { status: 502 } });
    });
  });
});
