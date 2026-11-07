import { OrdersController } from '../orders.controller';

/**
 * The location route must not run the item sync: on an issued or paid
 * invoice that voids it and starts a draft (see manual-orders.service).
 */
describe('OrdersController change origin location', () => {
  it("doesn't reset the order's invoice", async () => {
    const manualOrdersService = {
      changeOriginLocation: jest.fn().mockResolvedValue({ id: 'order-1' }),
      syncInvoiceAfterItems: jest.fn(),
      syncInvoiceAfterLocationChange: jest.fn(),
    };
    const controller = Object.assign(
      Object.create(OrdersController.prototype),
      {
        manualOrdersService,
        locationAccess: { assertCanActAt: jest.fn() },
      },
    ) as OrdersController;

    await controller.changeOriginLocation(
      { companyId: 'company-1' } as any,
      'order-1',
      { locationId: 'location-2' },
      '127.0.0.1',
      'Mozilla/5.0',
    );

    expect(
      manualOrdersService.syncInvoiceAfterLocationChange,
    ).toHaveBeenCalledWith('company-1', 'order-1');
    expect(manualOrdersService.syncInvoiceAfterItems).not.toHaveBeenCalled();
  });
});
