/// <reference types="jest" />
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';

// A customer attached on the order page after the draft invoice existed never
// reached the invoice: syncFromOrder refreshed lines and discount only.
describe('InvoiceService.syncFromOrder customer', () => {
  let results: unknown[][];
  let sets: Record<string, unknown>[];
  let tx: any;
  let service: InvoiceService;

  beforeEach(() => {
    results = [];
    sets = [];
    tx = {
      select: jest.fn(() => tx),
      from: jest.fn(() => tx),
      where: jest.fn(() => tx),
      limit: jest.fn(() => tx),
      update: jest.fn(() => tx),
      delete: jest.fn(() => tx),
      set: jest.fn((values: Record<string, unknown>) => {
        sets.push(values);
        return tx;
      }),
      execute: jest.fn(() => Promise.resolve(results.shift() ?? [])),
    };
    service = new InvoiceService(
      tx,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  // Draft, order, customer check; then an order with no items, so the sync
  // stops after zeroing the totals.
  const run = (
    invoiceCustomerId: string | null,
    orderCustomerId: string | null,
    customerExists = true,
  ) => {
    results = [
      [{ id: 'inv-1', status: 'draft', customerId: invoiceCustomerId }],
      [{ id: 'order-1', customerId: orderCustomerId }],
      ...(orderCustomerId
        ? [customerExists ? [{ id: orderCustomerId }] : []]
        : []),
    ];
    return service.syncFromOrder('order-1', 'company-1', { tx });
  };

  it('links the draft to a customer attached on the order afterwards', async () => {
    await run(null, 'cust-1');

    expect(sets[0]).toMatchObject({
      customerId: 'cust-1',
      customerSnapshot: null,
    });
  });

  it('moves the draft to the order’s new customer', async () => {
    await run('cust-1', 'cust-2');

    expect(sets[0]).toMatchObject({ customerId: 'cust-2' });
  });

  it('leaves the draft alone when the customer is unchanged', async () => {
    await run('cust-1', 'cust-1');

    expect(sets[0]).not.toHaveProperty('customerId');
    expect(sets[0]).not.toHaveProperty('customerSnapshot');
  });

  it('keeps the draft’s customer when the order has none or it was deleted', async () => {
    await run('cust-1', null);
    expect(sets[0]).not.toHaveProperty('customerId');

    sets = [];
    await run('cust-1', 'cust-gone', false);
    expect(sets[0]).not.toHaveProperty('customerId');
  });
});
