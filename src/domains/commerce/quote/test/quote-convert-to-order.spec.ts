import { QuoteService } from '../quote.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const proto = QuoteService.prototype as any;

// A drizzle chain whose execute() answers from a queue, in call order.
function txAnswering(answers: unknown[][]) {
  const tx: any = {};
  for (const m of [
    'select',
    'from',
    'where',
    'for',
    'orderBy',
    'limit',
    'update',
    'set',
  ]) {
    tx[m] = jest.fn(() => tx);
  }
  tx.execute = jest.fn(async () => answers.shift() ?? []);
  return tx;
}

const quote = (customerId: string | null) => ({
  id: 'quote-1',
  storeId: 'store-1',
  customerId,
  convertedOrderId: null,
});

const item = { variantId: 'variant-1', quantity: 1, unitPriceMinor: 5000 };

const saved = (overrides: Record<string, any>) => ({
  id: 'addr-1',
  label: null,
  firstName: 'Ada',
  lastName: 'Obi',
  phone: null,
  line1: '12 Allen Avenue',
  line2: null,
  city: 'Ikeja',
  state: 'Lagos',
  postalCode: null,
  country: 'Nigeria',
  isDefaultShipping: false,
  isDefaultBilling: false,
  ...overrides,
});

function convert(answers: unknown[][], input: Record<string, any> = {}) {
  const tx = txAnswering(answers);
  const manualOrdersService = {
    createManualOrder: jest.fn().mockResolvedValue({ id: 'order-1' }),
    addItem: jest.fn(),
    addCustomItem: jest.fn(),
    syncInvoiceAfterItems: jest.fn(),
    recalculateTotals: jest.fn(),
  };
  const self = {
    manualOrdersService,
    customerDefaultOrderAddresses: proto.customerDefaultOrderAddresses,
  };
  const run = proto.convertToManualOrderTx.call(
    self,
    tx,
    'company-1',
    'quote-1',
    {
      originInventoryLocationId: 'loc-1',
      currency: 'NGN',
      fulfillmentModel: 'payment_first',
      ...input,
    },
  );
  return {
    run,
    created: () => manualOrdersService.createManualOrder.mock,
    synced: manualOrdersService.syncInvoiceAfterItems,
    orders: manualOrdersService,
    tx,
  };
}

// The Create Order sheet reset its form on opening, wiping the addresses it
// had filled for the quote's customer, so the order came out with a customer
// but no address, and the order page showed no customer at all.
describe('QuoteService.convertToManualOrderTx addresses', () => {
  it("gives a customer's order their default addresses when none are sent", async () => {
    const { run, created } = convert([
      [quote('customer-1')],
      [item],
      [{ billingEmail: 'ada@obi.ng', phone: '0800' }],
      [
        saved({ id: 'addr-home', isDefaultShipping: true }),
        saved({
          id: 'addr-office',
          line1: '1 Broad Street',
          isDefaultBilling: true,
        }),
      ],
    ]);
    await run;

    const input = created().calls[0][1];
    expect(input.customerId).toBe('customer-1');
    expect(input.shippingAddress).toMatchObject({
      customerAddressId: 'addr-home',
      address1: '12 Allen Avenue',
      email: 'ada@obi.ng',
      phone: '0800',
    });
    expect(input.billingAddress).toMatchObject({
      customerAddressId: 'addr-office',
      address1: '1 Broad Street',
    });
  });

  it('keeps the addresses the sheet sent', async () => {
    const sent = { address1: '5 Marina', city: 'Lagos' };
    const { run, created } = convert([[quote('customer-1')], [item]], {
      shippingAddress: sent,
      billingAddress: sent,
    });
    await run;

    const input = created().calls[0][1];
    expect(input.shippingAddress).toBe(sent);
    expect(input.billingAddress).toBe(sent);
  });

  it('leaves the addresses empty with no customer', async () => {
    const { run, created } = convert([[quote(null)], [item]]);
    await run;

    const input = created().calls[0][1];
    expect(input.customerId).toBeNull();
    expect(input.shippingAddress).toBeNull();
    expect(input.billingAddress).toBeNull();
  });
});

// The invoice was only made when "Ready to invoice" was ticked, so a quote's
// draft order had no invoice even with invoicing on. A manual order gets one
// as soon as it has items; syncInvoiceAfterItems itself checks invoicing is on.
describe('QuoteService.convertToManualOrderTx invoice', () => {
  it.each([false, true])(
    'syncs the invoice after adding the items (skipDraft: %s)',
    async (skipDraft) => {
      const { run, synced } = convert([[quote(null)], [item]], { skipDraft });
      await run;

      expect(synced).toHaveBeenCalledWith('company-1', 'order-1', {
        tx: expect.anything(),
      });
    },
  );
});

// Conversion dropped the quote's own discount, shipping, adjustment and
// each line's discount, so the order (and the payment asked for on it)
// came to less than the quote the customer agreed to.
describe('QuoteService.convertToManualOrderTx totals', () => {
  const priced = (over: Record<string, any> = {}) => ({
    ...quote(null),
    discountMinor: 0,
    shippingMinor: 0,
    adjustmentMinor: 0,
    ...over,
  });

  it("puts the quote's discount and shipping on the order", async () => {
    const { run, tx } = convert([
      [priced({ discountMinor: 10_000, shippingMinor: 5_000 })],
      [item],
    ]);
    await run;

    expect(tx.set).toHaveBeenCalledWith(
      expect.objectContaining({
        discountTotal: '10000.00',
        discountTotalMinor: 1_000_000,
        shippingTotal: '5000.00',
        shippingTotalMinor: 500_000,
      }),
    );
  });

  it("takes a line's discount off its unit price, as the quote does", async () => {
    const { run, orders } = convert([
      [priced()],
      [
        {
          variantId: 'variant-1',
          quantity: 2,
          unitPriceMinor: 5_000,
          discountMinor: 1_000,
        },
        {
          variantId: null,
          nameSnapshot: 'Fitting',
          quantity: 4,
          unitPriceMinor: 2_000,
          discountMinor: 400,
        },
      ],
    ]);
    await run;

    expect(orders.addItem.mock.calls[0][1].unitPrice).toBe(4_500);
    expect(orders.addCustomItem.mock.calls[0][1].unitPrice).toBe(1_900);
  });

  it('adds an adjustment that adds as its own line', async () => {
    const { run, orders } = convert([
      [priced({ adjustmentMinor: 2_500 })],
      [item],
    ]);
    await run;

    expect(orders.addCustomItem).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({
        name: 'Adjustment',
        unitPrice: 2_500,
        quantity: 1,
      }),
      undefined,
      undefined,
      expect.anything(),
    );
  });

  it('folds an adjustment that takes off into the discount', async () => {
    const { run, tx, orders } = convert([
      [priced({ discountMinor: 1_000, adjustmentMinor: -500 })],
      [item],
    ]);
    await run;

    expect(orders.addCustomItem).not.toHaveBeenCalled();
    expect(tx.set).toHaveBeenCalledWith(
      expect.objectContaining({
        discountTotal: '1500.00',
        discountTotalMinor: 150_000,
      }),
    );
  });

  it('totals the order after its invoice, for when there is none', async () => {
    const { run, orders } = convert([[priced()], [item]]);
    await run;

    expect(orders.recalculateTotals).toHaveBeenCalledWith(
      'company-1',
      'order-1',
      {
        tx: expect.anything(),
      },
    );
    expect(
      orders.syncInvoiceAfterItems.mock.invocationCallOrder[0],
    ).toBeLessThan(orders.recalculateTotals.mock.invocationCallOrder[0]);
  });
});

// Converting never asked how the order reaches the customer, so a quote
// with no fee and a customer with no saved address came out "Not set",
// and never got a delivery.
describe('QuoteService.convertToManualOrderTx delivery', () => {
  const priced = (over: Record<string, any> = {}) => ({
    ...quote(null),
    discountMinor: 0,
    shippingMinor: 0,
    adjustmentMinor: 0,
    ...over,
  });

  it('makes it a pickup from the chosen location', async () => {
    const { run, tx } = convert(
      [[priced()], [item], [{ id: 'pickup-1', name: 'Lekki showroom' }]],
      { deliveryMethodType: 'pickup', pickupLocationId: 'pickup-1' },
    );
    await run;

    expect(tx.set).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryMethodType: 'pickup',
        pickupLocationId: 'pickup-1',
        shippingMethodLabel: 'Pickup - Lekki showroom',
      }),
    );
  });

  it('records Delivery or In store as chosen', async () => {
    const { run, tx } = convert([[priced()], [item]], {
      deliveryMethodType: 'in_store',
    });
    await run;

    expect(tx.set).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryMethodType: 'in_store',
        pickupLocationId: null,
        shippingMethodLabel: null,
      }),
    );
  });

  it('refuses pickup or in store for a quote with a delivery fee', async () => {
    const { run, created } = convert(
      [[priced({ shippingMinor: 3_000 })], [item]],
      { deliveryMethodType: 'in_store' },
    );

    await expect(run).rejects.toThrow("so it's a delivery");
    expect(created().calls).toHaveLength(0);
  });

  it("refuses a pickup location that isn't one of the store's", async () => {
    const { run, created } = convert([[priced()], [item], []], {
      deliveryMethodType: 'pickup',
      pickupLocationId: 'pickup-elsewhere',
    });

    await expect(run).rejects.toThrow('pickup locations');
    expect(created().calls).toHaveLength(0);
  });

  it('makes a quote with a fee a delivery when nothing was chosen', async () => {
    const { run, tx } = convert([[priced({ shippingMinor: 3_000 })], [item]]);
    await run;

    const set = tx.set.mock.calls[0][0];
    expect(set).toHaveProperty('deliveryMethodType');
    expect(set.shippingTotalMinor).toBe(300_000);
  });

  it('leaves how the order started when nothing was chosen and no fee', async () => {
    const { run, tx } = convert([[priced()], [item]]);
    await run;

    // Only the quote itself is updated (marked converted).
    for (const [values] of tx.set.mock.calls) {
      expect(values).not.toHaveProperty('deliveryMethodType');
    }
  });
});
