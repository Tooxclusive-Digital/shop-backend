import { OrderPaymentConfirmedNotificationService } from '../services/order-payment-confirmed.service';

// receiptLines runs against a stand-in: the database answers the order,
// then its lines.
const proto = OrderPaymentConfirmedNotificationService.prototype as any;

const receiptFor = (order: Record<string, unknown>) => {
  const answers: unknown[][] = [
    [{ total: '440000.00', discount: '0.00', ...order }],
    [{ name: 'Prestige Cotton Bedding Set', quantity: 2, total: '440000.00' }],
  ];
  const db: any = {};
  for (const m of ['select', 'from', 'where', 'limit', 'orderBy']) {
    db[m] = jest.fn(() => db);
  }
  db.execute = jest.fn(async () => answers.shift() ?? []);
  return proto.receiptLines.call({ db }, 'company-1', 'order-1');
};

describe('the payment email receipt', () => {
  it('leaves Delivery off a till sale', async () => {
    const receipt = await receiptFor({
      shipping: '0.00',
      deliveryMethod: 'in_store',
    });
    expect(receipt.shipping).toBeNull();
  });

  it('leaves Delivery off a pickup', async () => {
    const receipt = await receiptFor({
      shipping: '0.00',
      deliveryMethod: 'pickup',
    });
    expect(receipt.shipping).toBeNull();
  });

  it('shows a free delivery when the order was delivered', async () => {
    const receipt = await receiptFor({
      shipping: '0.00',
      deliveryMethod: 'shipping',
    });
    expect(receipt.shipping).toBe('0.00');
  });

  it('shows the fee on an older order with no method recorded', async () => {
    const receipt = await receiptFor({
      shipping: '2500.00',
      deliveryMethod: null,
    });
    expect(receipt.shipping).toBe('2500.00');
  });
});
