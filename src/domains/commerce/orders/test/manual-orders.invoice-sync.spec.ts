import { ManualOrdersService } from '../manual-orders.service';

// The order total is copied from its invoice, so it must be recalculated after the invoice syncs.
describe('ManualOrdersService.syncInvoiceAfterItems', () => {
  let results: unknown[][];
  let invoiceService: {
    createDraftFromOrder: jest.Mock;
    syncFromOrder: jest.Mock;
    voidAndRecreateDraft: jest.Mock;
  };
  let cache: { bumpCompanyVersion: jest.Mock };
  let companySettings: { getSetting: jest.Mock };
  let service: ManualOrdersService;
  let recalc: jest.SpyInstance;
  let tx: any;

  beforeEach(() => {
    results = [];
    tx = {
      select: jest.fn(() => tx),
      from: jest.fn(() => tx),
      innerJoin: jest.fn(() => tx),
      where: jest.fn(() => tx),
      orderBy: jest.fn(() => tx),
      limit: jest.fn(() => tx),
      execute: jest.fn(() => Promise.resolve(results.shift() ?? [])),
    };
    invoiceService = {
      createDraftFromOrder: jest.fn().mockResolvedValue({ id: 'inv-new' }),
      syncFromOrder: jest.fn().mockResolvedValue({ id: 'inv-1' }),
      voidAndRecreateDraft: jest.fn().mockResolvedValue({ id: 'inv-2' }),
    };
    cache = { bumpCompanyVersion: jest.fn().mockResolvedValue(undefined) };
    companySettings = { getSetting: jest.fn().mockResolvedValue(false) };

    service = new ManualOrdersService(
      tx,
      cache as any,
      { logAction: jest.fn() } as any,
      {} as any,
      invoiceService as any,
      companySettings as any,
      {} as any,
      {} as any,
      {} as any,
    );
    recalc = jest
      .spyOn(service as any, 'recalculateTotalsInTx')
      .mockResolvedValue(undefined);
  });

  const runsAfter = (sync: jest.Mock) =>
    expect(recalc.mock.invocationCallOrder[0]).toBeGreaterThan(
      sync.mock.invocationCallOrder[0],
    );

  it('recalculates the order after syncing a draft invoice', async () => {
    results = [[{ id: 'inv-1', status: 'draft' }]];

    await service.syncInvoiceAfterItems('company-1', 'order-1', {
      tx,
      skipPlanGate: true,
    });

    expect(invoiceService.syncFromOrder).toHaveBeenCalledTimes(1);
    expect(recalc).toHaveBeenCalledWith(tx, 'company-1', 'order-1');
    runsAfter(invoiceService.syncFromOrder);
  });

  it('recalculates the order after replacing an issued invoice', async () => {
    results = [[{ id: 'inv-1', status: 'paid' }]];

    await service.syncInvoiceAfterItems('company-1', 'order-1', {
      tx,
      skipPlanGate: true,
    });

    expect(invoiceService.voidAndRecreateDraft).toHaveBeenCalledTimes(1);
    runsAfter(invoiceService.voidAndRecreateDraft);
  });

  it('recalculates the order after creating its first invoice', async () => {
    results = [
      [],
      [{ id: 'order-1', storeId: 'store-1', currency: 'NGN' }],
      [{ id: 'item-1' }],
    ];

    await service.syncInvoiceAfterItems('company-1', 'order-1', {
      tx,
      skipPlanGate: true,
    });

    expect(invoiceService.createDraftFromOrder).toHaveBeenCalledTimes(1);
    runsAfter(invoiceService.createDraftFromOrder);
  });

  it('creates the first invoice when the order has only custom lines', async () => {
    results = [
      [],
      [{ id: 'order-1', storeId: 'store-1', currency: 'NGN' }],
      [],
      [{ id: 'custom-1' }],
    ];

    await service.syncInvoiceAfterItems('company-1', 'order-1', {
      tx,
      skipPlanGate: true,
    });

    expect(invoiceService.createDraftFromOrder).toHaveBeenCalledTimes(1);
  });

  // Changing an empty order's fulfilment location re-syncs its invoice,
  // and creating one for an order with no lines threw "Order has no items".
  it('creates no invoice for an order with no lines yet', async () => {
    results = [
      [],
      [{ id: 'order-1', storeId: 'store-1', currency: 'NGN' }],
      [],
      [],
    ];

    const invoice = await service.syncInvoiceAfterItems(
      'company-1',
      'order-1',
      { tx, skipPlanGate: true },
    );

    expect(invoice).toBeNull();
    expect(invoiceService.createDraftFromOrder).not.toHaveBeenCalled();
    expect(recalc).not.toHaveBeenCalled();
  });

  it('leaves the order alone when invoicing is off', async () => {
    results = [[{ planName: 'Starter' }]];

    const invoice = await service.syncInvoiceAfterItems('company-1', 'order-1');

    expect(invoice).toBeNull();
    expect(recalc).not.toHaveBeenCalled();
  });

  it('busts the order cache only when it owns the write', async () => {
    results = [[{ id: 'inv-1', status: 'draft' }]];
    await service.syncInvoiceAfterItems('company-1', 'order-1', {
      tx,
      skipPlanGate: true,
    });
    expect(cache.bumpCompanyVersion).not.toHaveBeenCalled();

    results = [
      [{ planName: 'Enterprise' }],
      [{ id: 'inv-1', status: 'draft' }],
    ];
    await service.syncInvoiceAfterItems('company-1', 'order-1');
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('company-1');
  });
});
