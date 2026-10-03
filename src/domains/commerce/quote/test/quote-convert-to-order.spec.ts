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
