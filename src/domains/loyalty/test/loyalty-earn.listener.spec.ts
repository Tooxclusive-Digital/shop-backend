import { LoyaltyEarnListener } from '../loyalty-earn.listener';

/**
 * Points for every way an order gets paid: the listener credits the
 * order's customer once a payment leaves the order (or its invoice) fully
 * paid, and never for a deposit, a guest, or an unknown order.
 */
describe('LoyaltyEarnListener', () => {
  const COMPANY = 'c1';

  function setup(rows: {
    invoiceOrder?: { orderId: string | null }[];
    order?: { customerId: string | null; total: string; paidAt: Date | null }[];
    paidInvoice?: { id: string }[];
  }) {
    // Each select in the order the listener makes them.
    const queue: unknown[][] = [];
    const select = jest.fn(() => {
      const chain: any = {};
      chain.from = () => chain;
      chain.where = () => chain;
      chain.limit = () => chain;
      chain.execute = async () => queue.shift() ?? [];
      return chain;
    });
    const loyalty = { creditForOrder: jest.fn().mockResolvedValue(undefined) };
    const listener = new LoyaltyEarnListener({ select } as any, loyalty as any);
    return { listener, loyalty, queue, rows };
  }

  it('credits the customer when the payment marks the order paid', async () => {
    const { listener, loyalty, queue } = setup({});
    queue.push([
      { customerId: 'cust1', total: '45000.00', paidAt: new Date() },
    ]);

    await listener.onPayment({
      companyId: COMPANY,
      paymentId: 'p1',
      orderId: 'o1',
      invoiceId: null,
    });

    expect(loyalty.creditForOrder).toHaveBeenCalledWith(
      COMPANY,
      'cust1',
      'o1',
      45000,
    );
  });

  it('finds the order through an invoice payment, and credits when the invoice is paid', async () => {
    const { listener, loyalty, queue } = setup({});
    queue.push([{ orderId: 'o2' }]); // the invoice's order
    queue.push([{ customerId: 'cust2', total: '12000.00', paidAt: null }]);
    queue.push([{ id: 'inv1' }]); // its invoice is paid

    await listener.onPayment({
      companyId: COMPANY,
      paymentId: 'p2',
      orderId: null,
      invoiceId: 'inv1',
    });

    expect(loyalty.creditForOrder).toHaveBeenCalledWith(
      COMPANY,
      'cust2',
      'o2',
      12000,
    );
  });

  it('credits nothing for a deposit (order and invoice not yet paid)', async () => {
    const { listener, loyalty, queue } = setup({});
    queue.push([{ customerId: 'cust3', total: '380000.00', paidAt: null }]);
    queue.push([]); // no paid invoice

    await listener.onPayment({
      companyId: COMPANY,
      paymentId: 'p3',
      orderId: 'o3',
      invoiceId: 'inv3',
    });

    expect(loyalty.creditForOrder).not.toHaveBeenCalled();
  });

  it('credits nothing for a guest order', async () => {
    const { listener, loyalty, queue } = setup({});
    queue.push([{ customerId: null, total: '9000.00', paidAt: new Date() }]);

    await listener.onPayment({
      companyId: COMPANY,
      paymentId: 'p4',
      orderId: 'o4',
      invoiceId: null,
    });

    expect(loyalty.creditForOrder).not.toHaveBeenCalled();
  });

  it('does nothing for a payment with no order', async () => {
    const { listener, loyalty, queue } = setup({});
    queue.push([{ orderId: null }]); // an invoice with no order

    await listener.onPayment({
      companyId: COMPANY,
      paymentId: 'p5',
      orderId: null,
      invoiceId: 'inv5',
    });

    expect(loyalty.creditForOrder).not.toHaveBeenCalled();
  });

  it('never throws into the payment', async () => {
    const { loyalty } = setup({});
    loyalty.creditForOrder.mockRejectedValueOnce(new Error('db down'));
    const select = jest.fn(() => {
      throw new Error('db down');
    });
    const broken = new LoyaltyEarnListener({ select } as any, loyalty as any);

    await expect(
      broken.onPayment({
        companyId: COMPANY,
        paymentId: 'p6',
        orderId: 'o6',
        invoiceId: null,
      }),
    ).resolves.toBeUndefined();
  });
});
