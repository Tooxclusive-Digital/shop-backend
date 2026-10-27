import { CheckoutService } from '../checkout.service';

// resolveOriginInTx runs against a stand-in rather than a fully wired
// CheckoutService.
const proto = CheckoutService.prototype as any;

const effects = [{ variantId: 'towel', quantity: 2 }];

const standIn = (choice: { locationId: string; fillsAll: boolean } | null) => ({
  availability: { pickOnlineOrigin: jest.fn().mockResolvedValue(choice) },
});

const tx = {
  query: {
    pickupLocations: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'pickup-1', inventoryLocationId: 'lekki' }),
    },
  },
};

describe('CheckoutService.resolveOriginInTx', () => {
  it("ships an online delivery from the best location for the customer's state", async () => {
    const self = standIn({ locationId: 'abuja', fillsAll: true });

    await expect(
      proto.resolveOriginInTx.call(
        self,
        tx,
        'company-1',
        {
          channel: 'online',
          storeId: 'store-1',
          deliveryMethodType: 'shipping',
          shippingAddress: { state: 'FCT' },
          originInventoryLocationId: 'warehouse',
        },
        effects,
      ),
    ).resolves.toBe('abuja');
    expect(self.availability.pickOnlineOrigin).toHaveBeenCalledWith(
      'company-1',
      'store-1',
      effects,
      'FCT',
      tx,
    );
  });

  it("keeps the checkout's origin when the store has no online location", async () => {
    await expect(
      proto.resolveOriginInTx.call(
        standIn(null),
        tx,
        'company-1',
        {
          channel: 'online',
          storeId: 'store-1',
          deliveryMethodType: 'shipping',
          shippingAddress: { state: 'Lagos' },
          originInventoryLocationId: 'warehouse',
        },
        effects,
      ),
    ).resolves.toBe('warehouse');
  });

  it('sends a pickup order from its pickup point', async () => {
    const self = standIn({ locationId: 'abuja', fillsAll: true });

    await expect(
      proto.resolveOriginInTx.call(
        self,
        tx,
        'company-1',
        {
          channel: 'online',
          storeId: 'store-1',
          deliveryMethodType: 'pickup',
          pickupLocationId: 'pickup-1',
          originInventoryLocationId: 'warehouse',
        },
        effects,
      ),
    ).resolves.toBe('lekki');
    expect(self.availability.pickOnlineOrigin).not.toHaveBeenCalled();
  });

  it("leaves a till checkout at the till's location", async () => {
    const self = standIn({ locationId: 'abuja', fillsAll: true });

    await expect(
      proto.resolveOriginInTx.call(
        self,
        tx,
        'company-1',
        {
          channel: 'pos',
          storeId: 'store-1',
          deliveryMethodType: 'shipping',
          originInventoryLocationId: 'lekki',
        },
        effects,
      ),
    ).resolves.toBe('lekki');
    expect(self.availability.pickOnlineOrigin).not.toHaveBeenCalled();
  });
});
