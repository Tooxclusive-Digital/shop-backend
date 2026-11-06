import { PaymentService } from '../payment.service';

// sendReceiptEmail runs against a stand-in rather than a fully wired
// PaymentService: the database answers the payment, then its order.
const proto = PaymentService.prototype as any;

const standIn = (payment: Record<string, unknown>) => {
  const answers: unknown[][] = [
    [
      {
        id: 'payment-1',
        orderId: 'order-1',
        storeId: null,
        method: 'pos',
        currency: 'NGN',
        amountMinor: 44_000_000,
        confirmedAt: new Date('2026-11-06T12:41:43.000Z'),
        receivedAt: null,
        ...payment,
      },
    ],
    [
      {
        id: 'order-1',
        orderNumber: 'ORD-000017',
        checkoutId: null,
        customerId: 'customer-1',
        storeId: 'store-1',
      },
    ],
  ];
  const db: any = {};
  for (const m of ['select', 'from', 'where']) db[m] = jest.fn(() => db);
  db.execute = jest.fn(async () => answers.shift() ?? []);

  return {
    db,
    resolveOrderCustomerEmail: jest.fn().mockResolvedValue('irene@example.com'),
    resolveOrderCustomerFirstName: jest.fn().mockResolvedValue('Irene'),
    getStore: jest.fn(async (_companyId: string, storeId?: string | null) =>
      storeId === 'store-1' ? { name: 'LSA home' } : null,
    ),
    paymentReceipt: {
      generateReceiptPdfUrl: jest
        .fn()
        .mockResolvedValue({ pdfUrl: 'https://cdn/r.pdf', storageKey: 'k' }),
      attachPdfToReceiptByPaymentId: jest.fn(),
    },
    paymentConfirmedEmail: { sendOrderPaymentConfirmedEmail: jest.fn() },
  };
};

describe('PaymentService.sendReceiptEmail', () => {
  it("brands a till payment saved without a store with its order's store, and greets the customer", async () => {
    const self = standIn({});

    await proto.sendReceiptEmail.call(self, 'company-1', 'payment-1');

    expect(
      self.paymentConfirmedEmail.sendOrderPaymentConfirmedEmail,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        storeName: 'LSA home',
        customerName: 'Irene',
        // The till's card machine reads as Card, not "Payment".
        method: 'card_manual',
      }),
    );
  });

  it("keeps the payment's own store when it has one", async () => {
    const self = standIn({ storeId: 'store-1', method: 'cash' });

    await proto.sendReceiptEmail.call(self, 'company-1', 'payment-1');

    expect(
      self.paymentConfirmedEmail.sendOrderPaymentConfirmedEmail,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ storeId: 'store-1', method: 'cash' }),
    );
  });
});
