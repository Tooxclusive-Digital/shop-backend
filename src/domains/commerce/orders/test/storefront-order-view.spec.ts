import { toStorefrontOrderView } from '../storefront-order-view';

// The storefront order endpoint is public to anyone with the order link, so
// what it returns is a whitelist — these pin the fields that must never
// leave, and the derived ones the order page relies on.
describe('toStorefrontOrderView', () => {
  const order = {
    id: 'ord-1',
    orderNumber: 'ORD-000169',
    companyId: 'company-1',
    status: 'paid',
    currency: 'NGN',
    deliveryMethodType: 'pickup',
    pickupLocationId: 'pickup-1',
    shippingMethodLabel: 'Pickup - Lekki Pick Up',
    shippingAddress: null,
    billingAddress: { email: 'ada@example.test' },
    paymentMethodType: 'gateway',
    paymentProvider: 'paystack',
    subtotal: '1500.00',
    discountTotal: '0.00',
    taxTotal: '104.65',
    shippingTotal: '0.00',
    total: '1500.00',
    zohoSyncError: 'token expired',
    idempotencyKey: 'key-1',
    createdAt: '2026-10-03T07:28:26.277Z',
    paidAt: '2026-10-03T07:31:20.000Z',
    fulfilledAt: null,
  };

  const item = {
    id: 'item-1',
    companyId: 'company-1',
    productId: 'product-1',
    name: 'Cosy Home Slippers',
    sku: '019F7A-VAR-AB4AB9',
    quantity: 2,
    unitPrice: '750.00',
    lineTotal: '1500.00',
    unitCost: '400.00',
    metadata: { variantTitle: 'Size 42' },
    imageUrl: 'https://cdn.example.test/slippers.jpg',
  };

  const build = (overrides: Partial<typeof order> = {}) =>
    toStorefrontOrderView({
      order: { ...order, ...overrides },
      items: [item],
      pickupLocation: {
        name: 'Lekki Pick Up',
        address: { address1: '12 Admiralty Way', address2: null },
        state: 'Lagos',
        instructions: 'Ring the bell at the gate.',
      },
      customer: { firstName: 'Ada', billingEmail: 'billing@example.test' },
      payment: {
        id: 'pay-1',
        method: 'gateway',
        status: 'succeeded',
        provider: 'paystack',
        amountMinor: 150000,
        currency: 'NGN',
        createdAt: '2026-10-03T07:28:26.341Z',
      },
      evidenceCount: 0,
      alreadyPaidMinor: 150000,
      remainingMinor: 0,
      amountDueNowMinor: 0,
    });

  it('leaves out internal fields and the cost price', () => {
    const view = build() as Record<string, any>;

    for (const key of [
      'companyId',
      'zohoSyncError',
      'idempotencyKey',
      'events',
    ]) {
      expect(view).not.toHaveProperty(key);
    }
    expect(view.items[0]).not.toHaveProperty('unitCost');
    expect(view.items[0]).not.toHaveProperty('sku');
    expect(view.items[0]).toEqual({
      id: 'item-1',
      productId: 'product-1',
      serviceId: null,
      name: 'Cosy Home Slippers',
      variantTitle: 'Size 42',
      quantity: 2,
      unitPrice: '750.00',
      lineTotal: '1500.00',
      imageUrl: 'https://cdn.example.test/slippers.jpg',
    });
  });

  it('gives a pickup order its location and no delivery address', () => {
    const view = build();

    expect(view.pickupLocation).toEqual({
      name: 'Lekki Pick Up',
      address1: '12 Admiralty Way',
      address2: null,
      state: 'Lagos',
      instructions: 'Ring the bell at the gate.',
    });
    expect(view.shippingAddress).toBeNull();
  });

  it('gives a delivery order its address and no pickup location', () => {
    const view = build({
      deliveryMethodType: 'shipping',
      shippingAddress: {
        firstName: 'Ada',
        lastName: 'Obi',
        email: 'ada@example.test',
        address1: '1 Broad Street',
        city: 'Ikeja',
        state: 'Lagos',
      } as any,
    });

    expect(view.pickupLocation).toBeNull();
    expect(view.shippingAddress).toMatchObject({
      firstName: 'Ada',
      address1: '1 Broad Street',
      city: 'Ikeja',
    });
    expect(view.shippingAddress).not.toHaveProperty('email');
  });

  it('takes the contact from the checkout first, then the customer', () => {
    expect(build().contact).toEqual({
      firstName: 'Ada',
      email: 'ada@example.test',
    });
    expect(build({ billingAddress: null as any }).contact.email).toBe(
      'billing@example.test',
    );
  });

  it('reads an inclusive tax from totals that add up without it', () => {
    expect(build().taxIncluded).toBe(true);
  });

  it('reads an exclusive tax from a total that includes it', () => {
    expect(build({ total: '1604.65' }).taxIncluded).toBe(false);
  });

  it('is not inclusive when there is no tax', () => {
    expect(build({ taxTotal: '0.00' }).taxIncluded).toBe(false);
  });
});
