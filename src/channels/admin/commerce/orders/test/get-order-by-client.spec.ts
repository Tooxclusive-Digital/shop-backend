import { runWithAppVersion } from 'src/infrastructure/app-version/app-version';
import { OrdersController } from '../orders.controller';

/**
 * GET /orders/:id by client. The admin, and the app from 2.0.1, get the
 * order as it is. Older apps get who did what inside each event's
 * message. Only 1.1.1 (no
 * X-App-Version) gets the customer put into the address and every
 * location's orders; 2.0.0 reads `customer` itself and is scoped as the
 * admin is.
 */
describe('OrdersController get, by client', () => {
  const order = {
    id: 'order-1',
    shippingAddress: null,
    billingAddress: null,
    customer: {
      firstName: 'Ada',
      lastName: 'Obi',
      phone: '+2348000000000',
      email: 'ada@example.com',
    },
    events: [{ message: 'Order created', actorName: 'Tolu' }],
  };
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    permissions: ['orders.read'],
  } as any;

  function setup() {
    const orders = { getOrder: jest.fn().mockResolvedValue(order) };
    const controller = Object.assign(
      Object.create(OrdersController.prototype),
      { orders },
    ) as OrdersController;
    return { controller, orders };
  }

  it('gives the admin the order as it is, from their locations', async () => {
    const { controller, orders } = setup();
    const result = await controller.get(user, 'order-1', 'Mozilla/5.0');
    expect(result).toBe(order);
    expect(orders.getOrder).toHaveBeenCalledWith('company-1', 'order-1', {
      userId: 'user-1',
    });
  });

  it('gives 1.1.1 the customer as the address, from any location', async () => {
    const { controller, orders } = setup();
    const result: any = await controller.get(user, 'order-1', 'okhttp/4.12.0');
    expect(result.shippingAddress).toMatchObject({
      address1: '+2348000000000',
      city: 'ada@example.com',
    });
    expect(result.events[0].message).toBe('Order created · by Tolu');
    expect(orders.getOrder).toHaveBeenCalledWith('company-1', 'order-1', null);
  });

  it('gives 2.0.0 no stand-in address, from their locations', async () => {
    const { controller, orders } = setup();
    const result: any = await runWithAppVersion('2.0.0', () =>
      controller.get(user, 'order-1', 'okhttp/4.12.0'),
    );
    expect(result.shippingAddress).toBeNull();
    expect(result.customer).toEqual(order.customer);
    expect(result.events[0].message).toBe('Order created · by Tolu');
    expect(orders.getOrder).toHaveBeenCalledWith('company-1', 'order-1', {
      userId: 'user-1',
    });
  });

  it('gives 2.0.1 on the order as the admin gets it, names apart', async () => {
    const { controller } = setup();
    for (const version of ['2.0.1', '2.1.0', '3.0.0']) {
      const result = await runWithAppVersion(version, () =>
        controller.get(user, 'order-1', 'okhttp/4.12.0'),
      );
      expect(result).toBe(order);
    }
  });
});
