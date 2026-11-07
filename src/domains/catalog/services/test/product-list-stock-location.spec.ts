import { ProductsService } from '../products.service';

/**
 * A product list counts stock where it's asked to. The Expo app sends the
 * location the person is working at, so a product on their shelves isn't
 * shown as out of stock just because the online-fulfilment location has
 * none. Without a location (admin, the storefront) it stays the online
 * locations.
 */
describe('ProductsService.stockLocationIds', () => {
  const make = () => {
    const getOnlineLocationIds = jest.fn().mockResolvedValue(['loc-online']);
    const svc = Object.create(ProductsService.prototype) as ProductsService;
    Object.assign(svc, { inventoryAvailability: { getOnlineLocationIds } });
    const stockLocationIds = (locationId?: string) =>
      (svc as any).stockLocationIds('co', 'store', locationId) as Promise<
        string[]
      >;
    return { stockLocationIds, getOnlineLocationIds };
  };

  it('counts the one location asked for', async () => {
    const { stockLocationIds, getOnlineLocationIds } = make();
    await expect(stockLocationIds('loc-showroom')).resolves.toEqual([
      'loc-showroom',
    ]);
    expect(getOnlineLocationIds).not.toHaveBeenCalled();
  });

  it('counts the online-fulfilment locations otherwise', async () => {
    const { stockLocationIds, getOnlineLocationIds } = make();
    await expect(stockLocationIds()).resolves.toEqual(['loc-online']);
    expect(getOnlineLocationIds).toHaveBeenCalledWith('co', 'store');
  });
});
