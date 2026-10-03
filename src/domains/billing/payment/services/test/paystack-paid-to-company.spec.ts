import { BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';
import { PaystackService } from '../paystack.service';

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

  // Paystack's transaction object for an order paid on store-1's checkout.
  const charge = (overrides: Record<string, any> = {}) => ({
    status: 'success',
    reference: 'ORD-000169-d7d55cac541b',
    amount: 25_000 * 100,
    currency: 'NGN',
    fees: 47_500,
    subaccount: { subaccount_code: 'ACCT_mine' },
    metadata: { orderId: 'order-1', settlementModel: 'subaccount' },
    ...overrides,
  });

  let db: any;
  let subaccounts: { usesSubaccount: jest.Mock; getSubaccountCode: jest.Mock };
  let payment: { finalizeGatewayPaymentForOrder: jest.Mock };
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
    payment = {
      // Not fully paid, so the admin email (not under test) stays out of it.
      finalizeGatewayPaymentForOrder: jest
        .fn()
        .mockResolvedValue({ orderFullyPaid: false }),
    };
    http = { get: jest.fn() };

    service = new PaystackService(
      db,
      http as any,
      {} as any,
      payment as any,
      { sendOrderPaidAdminEmail: jest.fn() } as any,
      subaccounts as any,
    );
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

  describe('verifyAndSyncOrder', () => {
    const verify = (data: ReturnType<typeof charge>, bankRows: unknown[]) => {
      http.get.mockReturnValue(of({ data: { status: true, data } }));
      db.execute
        .mockResolvedValueOnce([{ isEnabled: true, config: {} }]) // store's Paystack method
        .mockResolvedValueOnce([{ id: 'order-1' }]) // the order named in metadata
        .mockResolvedValueOnce(bankRows); // company's subaccounts
      return service.verifyAndSyncOrder('company-1', 'store-1', data.reference);
    };

    it("marks the order paid when the money went to this store's subaccount", async () => {
      await verify(charge(), [{ id: 'bank-1' }]);

      expect(payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'company-1',
          orderId: 'order-1',
          providerRef: 'ORD-000169-d7d55cac541b',
          amountMinor: 2_500_000,
        }),
      );
    });

    it('leaves the order unpaid when the charge settled to another merchant', async () => {
      const attempt = verify(
        charge({ subaccount: { subaccount_code: 'ACCT_someone_else' } }),
        [],
      );

      await expect(attempt).rejects.toThrow(
        'This payment was not made to this store.',
      );
      expect(payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
    });
  });
});
