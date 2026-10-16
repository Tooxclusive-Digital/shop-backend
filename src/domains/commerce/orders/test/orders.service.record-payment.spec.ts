import { OrdersService } from '../orders.service';

// Only the pieces recordPayment actually touches are mocked with any real
// behaviour — the rest of OrdersService's constructor deps (cache, stock,
// ledger, zohoBooks, notifications, loyalty, audit) are untouched by this
// method, so plain empty objects stand in for them.
function makeService(
  invoiceRow: { id: string; currency: string; status: string } | undefined,
) {
  const dbSelectChain = {
    select: jest.fn().mockReturnThis(),
    from: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue(invoiceRow ? [invoiceRow] : []),
  };

  const invoiceService = {
    issueInvoice: jest
      .fn()
      .mockResolvedValue({ id: invoiceRow?.id, status: 'sent' }),
  };

  const paymentService = {
    recordInvoicePayment: jest
      .fn()
      .mockResolvedValue({ paymentId: 'payment-1' }),
    recordOrderPayment: jest.fn().mockResolvedValue({ paymentId: 'payment-2' }),
  };

  const svc = new OrdersService(
    dbSelectChain as never,
    {} as never, // cache
    {} as never, // stock
    {} as never, // ledger
    {} as never, // zohoBooks
    {} as never, // notifications
    paymentService as never,
    {} as never, // loyalty
    {} as never, // audit
    invoiceService as never,
    { emit: jest.fn() } as never, // events
  );

  return { svc, invoiceService, paymentService, dbSelectChain };
}

describe('OrdersService.recordPayment — draft invoice auto-issue', () => {
  const dto = {
    amount: 5000,
    method: 'cash' as const,
    reference: undefined,
    note: undefined,
  };

  it('issues a still-draft invoice before recording the payment against it', async () => {
    const { svc, invoiceService, paymentService } = makeService({
      id: 'invoice-1',
      currency: 'NGN',
      status: 'draft',
    });

    await svc.recordPayment('company-1', 'order-1', dto, 'user-1');

    expect(invoiceService.issueInvoice).toHaveBeenCalledWith(
      'invoice-1',
      {},
      'company-1',
      'user-1',
      undefined,
      { autoSyncZoho: false },
    );
    expect(paymentService.recordInvoicePayment).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceId: 'invoice-1', amount: dto.amount }),
      'company-1',
      'user-1',
    );

    // Ordering matters — issue must happen before payment is recorded,
    // not just "both happened".
    const issueOrder = invoiceService.issueInvoice.mock.invocationCallOrder[0];
    const payOrder =
      paymentService.recordInvoicePayment.mock.invocationCallOrder[0];
    expect(issueOrder).toBeLessThan(payOrder);
  });

  it('does not call issueInvoice when the invoice is already issued', async () => {
    const { svc, invoiceService, paymentService } = makeService({
      id: 'invoice-2',
      currency: 'NGN',
      status: 'sent',
    });

    await svc.recordPayment('company-1', 'order-1', dto, 'user-1');

    expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    expect(paymentService.recordInvoicePayment).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceId: 'invoice-2' }),
      'company-1',
      'user-1',
    );
  });

  it('falls back to recordOrderPayment when no invoice exists for the order (Free/Pro path)', async () => {
    // The second db.execute() call (order lookup) needs its own row —
    // reuse the same chain but override execute for the order-currency
    // select that runs once no invoice is found.
    const { svc, invoiceService, paymentService, dbSelectChain } =
      makeService(undefined);
    dbSelectChain.execute
      .mockResolvedValueOnce([]) // invoice lookup — none found
      .mockResolvedValueOnce([{ currency: 'NGN' }]); // order lookup

    await svc.recordPayment('company-1', 'order-1', dto, 'user-1');

    expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    expect(paymentService.recordInvoicePayment).not.toHaveBeenCalled();
    expect(paymentService.recordOrderPayment).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order-1', amount: dto.amount }),
      'company-1',
      'user-1',
    );
  });

  it('does not call issueInvoice for a void invoice (falls through to the order-payment path instead)', async () => {
    const { svc, invoiceService, paymentService, dbSelectChain } = makeService({
      id: 'invoice-3',
      currency: 'NGN',
      status: 'void',
    });
    dbSelectChain.execute.mockResolvedValueOnce([
      { id: 'invoice-3', currency: 'NGN', status: 'void' },
    ]);
    dbSelectChain.execute.mockResolvedValueOnce([{ currency: 'NGN' }]);

    await svc.recordPayment('company-1', 'order-1', dto, 'user-1');

    expect(invoiceService.issueInvoice).not.toHaveBeenCalled();
    expect(paymentService.recordInvoicePayment).not.toHaveBeenCalled();
    expect(paymentService.recordOrderPayment).toHaveBeenCalled();
  });
});
