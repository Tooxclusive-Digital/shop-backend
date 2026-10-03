import { of, throwError } from 'rxjs';
import { PaystackService } from '../paystack.service';

const ORDER_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';

// What the webhook and the reconcile sweep rely on: the order comes from our
// records, then Paystack is asked about the reference directly.
describe('PaystackService.syncOrderPayment', () => {
  const originalKey = process.env.PAYSTACK_PLATFORM_SECRET_KEY;
  beforeAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = 'sk_test_platform';
  });
  afterAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = originalKey;
  });

  const charge = (overrides: Record<string, any> = {}) => ({
    status: 'success',
    reference: 'ORD-000169-d7d55cac541b',
    amount: 25_000 * 100,
    currency: 'NGN',
    subaccount: { subaccount_code: 'ACCT_mine' },
    metadata: { orderId: ORDER_ID },
    ...overrides,
  });

  let db: any;
  let http: { get: jest.Mock };
  let payment: { finalizeGatewayPaymentForOrder: jest.Mock };
  let orderPaidAdmin: { sendOrderPaidAdminEmail: jest.Mock };
  let service: PaystackService;

  beforeEach(() => {
    db = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      where: jest.fn(() => db),
      limit: jest.fn(() => db),
      execute: jest.fn(),
    };
    http = { get: jest.fn() };
    payment = { finalizeGatewayPaymentForOrder: jest.fn() };
    orderPaidAdmin = {
      sendOrderPaidAdminEmail: jest.fn().mockResolvedValue(undefined),
    };

    service = new PaystackService(
      db,
      http as any,
      {} as any,
      payment as any,
      orderPaidAdmin as any,
      {
        usesSubaccount: jest.fn().mockResolvedValue(true),
        getSubaccountCode: jest.fn().mockResolvedValue('ACCT_mine'),
      } as any,
    );
  });

  // Queues the database answers in the order the method asks for them.
  const ourRecords = () =>
    db.execute
      .mockResolvedValueOnce([
        { id: ORDER_ID, companyId: 'company-1', storeId: 'store-1' },
      ]) // the order, by id
      .mockResolvedValueOnce([{ isEnabled: true, config: {} }]) // its store's Paystack method
      .mockResolvedValueOnce([{ id: ORDER_ID }]) // the order again, within its company
      .mockResolvedValueOnce([{ id: 'bank-1' }]) // the company's subaccount
      .mockResolvedValueOnce([{ storeEmail: 'owner@shop.ng', name: 'Shop' }]); // for the email

  const paystackSays = (data: ReturnType<typeof charge>) =>
    http.get.mockReturnValue(of({ data: { status: true, data } }));

  it("returns not_found for an id that isn't a uuid, without querying", async () => {
    await expect(service.syncOrderPayment('not-an-order', 'ref')).resolves.toBe(
      'not_found',
    );
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("returns not_found for an order we don't have", async () => {
    db.execute.mockResolvedValueOnce([]);

    await expect(service.syncOrderPayment(ORDER_ID, 'ref')).resolves.toBe(
      'not_found',
    );
    expect(http.get).not.toHaveBeenCalled();
  });

  it('returns not_found when Paystack has never seen the reference', async () => {
    ourRecords();
    http.get.mockReturnValue(
      throwError(() => ({ isAxiosError: true, response: { status: 400 } })),
    );

    await expect(service.syncOrderPayment(ORDER_ID, 'ref')).resolves.toBe(
      'not_found',
    );
  });

  it('lets any other Paystack failure through', async () => {
    ourRecords();
    http.get.mockReturnValue(
      throwError(() => ({ isAxiosError: true, response: { status: 502 } })),
    );

    await expect(
      service.syncOrderPayment(ORDER_ID, 'ref'),
    ).rejects.toMatchObject({ response: { status: 502 } });
  });

  it('returns mismatch for a charge made for a different order', async () => {
    ourRecords();
    paystackSays(
      charge({ metadata: { orderId: '01a100aa-0aba-7744-9f31-0c2e6b1a7d40' } }),
    );

    await expect(
      service.syncOrderPayment(ORDER_ID, charge().reference),
    ).resolves.toBe('mismatch');
    expect(payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
  });

  it('returns not_paid while the charge is unpaid', async () => {
    ourRecords();
    paystackSays(charge({ status: 'abandoned' }));

    await expect(
      service.syncOrderPayment(ORDER_ID, charge().reference),
    ).resolves.toBe('not_paid');
    expect(payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
  });

  it('records the payment and emails the merchant', async () => {
    ourRecords();
    paystackSays(charge());
    payment.finalizeGatewayPaymentForOrder.mockResolvedValue({
      alreadyProcessed: false,
      orderFullyPaid: true,
    });

    await expect(
      service.syncOrderPayment(ORDER_ID, charge().reference),
    ).resolves.toBe('synced');
    expect(payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        storeId: 'store-1',
        orderId: ORDER_ID,
        amountMinor: 2_500_000,
      }),
    );
    expect(orderPaidAdmin.sendOrderPaidAdminEmail).toHaveBeenCalledTimes(1);
  });

  it("doesn't email again for a payment that was already recorded", async () => {
    ourRecords();
    paystackSays(charge());
    payment.finalizeGatewayPaymentForOrder.mockResolvedValue({
      alreadyProcessed: true,
    });

    await expect(
      service.syncOrderPayment(ORDER_ID, charge().reference),
    ).resolves.toBe('already_synced');
    expect(orderPaidAdmin.sendOrderPaidAdminEmail).not.toHaveBeenCalled();
  });
});
