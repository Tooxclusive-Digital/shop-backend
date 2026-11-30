// Some catalog services reach modules that use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { PriceChangeAction } from '../actions/kinds/price-change.action';
import { CreateProductAction } from '../actions/kinds/create-product.action';
import { AddVariantAction } from '../actions/kinds/add-variant.action';
import { ProductStatusAction } from '../actions/kinds/product-status.action';
import { MainPhotoAction } from '../actions/kinds/main-photo.action';
import { RecordPaymentAction } from '../actions/kinds/record-payment.action';
import { FulfilOrdersAction } from '../actions/kinds/fulfil-orders.action';
import {
  CreateCustomerAction,
  UpdateCustomerAction,
} from '../actions/kinds/customers.action';
import { CreateOrderAction } from '../actions/kinds/create-order.action';
import { CreateQuoteAction } from '../actions/kinds/quotes.action';
import { EditOrderAction } from '../actions/kinds/edit-order.action';
import { OrderDeliveryAction } from '../actions/kinds/order-delivery.action';
import {
  EditQuoteAction,
  SendQuoteAction,
} from '../actions/kinds/quote-edits.action';
import {
  DELIVERY_WORDS,
  deliveryTypeArg,
  describeDelivery,
} from '../actions/kinds/delivery-shared';
import { canActOnOrder, samePrefix } from '../actions/kinds/orders-shared';
import { isBrowser } from 'src/infrastructure/app-version/app-version';
import type { ActionScope } from '../actions/action.types';

const SCOPE: ActionScope = {
  companyId: 'c0000000-0000-4000-8000-000000000001',
  storeId: 'c0000000-0000-4000-8000-000000000002',
  userId: 'c0000000-0000-4000-8000-000000000003',
  permissions: ['products.update', 'products.create'],
  turnId: 'c0000000-0000-4000-8000-000000000004',
};
const PRODUCT = 'c0000000-0000-4000-8000-0000000000aa';

// A database that fails the test if it's touched: these refusals come
// from the arguments alone, before any read.
const untouchable = new Proxy(
  {},
  {
    get() {
      throw new Error('the database should not be read');
    },
  },
);

const errorOf = (out: unknown) => (out as { error?: string }).error ?? '';

describe('assistant change kinds: refused from the arguments', () => {
  const price = new PriceChangeAction(untouchable as any, {} as any);

  it('sale prices take percentOff, a price or clear, not percent', async () => {
    const out = await price.prepare(
      { productIds: [PRODUCT], field: 'sale', percent: 10 },
      SCOPE,
    );
    expect(errorOf(out)).toContain('percentOff');
  });

  it('a regular price has no percentOff (that is a sale)', async () => {
    const out = await price.prepare(
      { productIds: [PRODUCT], percentOff: 20 },
      SCOPE,
    );
    expect(errorOf(out)).toContain('sale');
  });

  it('wants exactly one way to change the price', async () => {
    const out = await price.prepare(
      { productIds: [PRODUCT], percent: 10, price: 5000 },
      SCOPE,
    );
    expect(errorOf(out)).toContain('exactly one');
  });

  it('says a made-up id is one', async () => {
    const out = await price.prepare(
      { productIds: ['wool-rug-id'], percent: 10 },
      SCOPE,
    );
    expect(errorOf(out)).toContain("isn't a product id");
  });

  it('a new product needs a name and a price above zero', async () => {
    const create = new CreateProductAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await create.prepare({ price: 5000 }, SCOPE))).toContain(
      'name',
    );
    expect(
      errorOf(await create.prepare({ name: 'Linen throw' }, SCOPE)),
    ).toContain('price');
    expect(
      errorOf(
        await create.prepare(
          { name: 'Linen throw', price: 5000, salePrice: 6000 },
          SCOPE,
        ),
      ),
    ).toContain('below the price');
  });

  it('a variant needs a real product id', async () => {
    const add = new AddVariantAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(
      errorOf(await add.prepare({ productId: 'towel-id' }, SCOPE)),
    ).toContain("isn't a product id");
  });

  it('a status is published, draft or archived', async () => {
    const status = new ProductStatusAction(untouchable as any, {} as any);
    expect(
      errorOf(
        await status.prepare({ productIds: [PRODUCT], status: 'live' }, SCOPE),
      ),
    ).toContain('active');
  });

  it('a main photo needs a product id', async () => {
    const photo = new MainPhotoAction(untouchable as any, {} as any);
    expect(errorOf(await photo.prepare({ photo: 2 }, SCOPE))).toContain(
      'productId',
    );
  });

  it('a payment needs its order', async () => {
    const pay = new RecordPaymentAction(
      untouchable as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await pay.prepare({ method: 'cash' }, SCOPE))).toContain(
      'Which order',
    );
  });

  it('sending out needs the orders', async () => {
    const send = new FulfilOrdersAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await send.prepare({ orders: [] }, SCOPE))).toContain(
      'Which orders',
    );
  });

  it('a new customer needs a name; an update needs a real customer id', async () => {
    const create = new CreateCustomerAction(untouchable as any, {} as any);
    expect(
      errorOf(await create.prepare({ phone: '08030000000' }, SCOPE)),
    ).toContain('name');
    const update = new UpdateCustomerAction(untouchable as any, {} as any);
    expect(
      errorOf(
        await update.prepare({ customerId: 'ada-id', phone: '1' }, SCOPE),
      ),
    ).toContain("isn't a customer id");
  });

  it('an order or quote for a made-up customer is refused', async () => {
    const order = new CreateOrderAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(
      errorOf(await order.prepare({ customerId: 'ada', items: [] }, SCOPE)),
    ).toContain("isn't a customer id");
    const quote = new CreateQuoteAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await quote.prepare({}, SCOPE))).toContain(
      'Who is the quote for',
    );
  });
});

describe('assistant order and quote changes: refused from the arguments', () => {
  it('changing an order or its delivery needs the order', async () => {
    const edit = new EditOrderAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await edit.prepare({}, SCOPE))).toContain('Which order');
    const delivery = new OrderDeliveryAction(
      untouchable as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    expect(errorOf(await delivery.prepare({}, SCOPE))).toContain('Which order');
  });

  it('changing or sending a quote needs the quote', async () => {
    const edit = new EditQuoteAction(untouchable as any, {} as any);
    expect(errorOf(await edit.prepare({}, SCOPE))).toContain('Which quote');
    const send = new SendQuoteAction(untouchable as any, {} as any);
    expect(errorOf(await send.prepare({}, SCOPE))).toContain('Which quote');
  });
});

describe('delivery on an order', () => {
  it('reads what the merchant says as a delivery method', () => {
    expect(deliveryTypeArg('delivery')).toBe('shipping');
    expect(deliveryTypeArg('Collect')).toBe('pickup');
    expect(deliveryTypeArg('in store')).toBe('in_store');
    expect(deliveryTypeArg(undefined)).toBeUndefined();
    expect(deliveryTypeArg('courier')).toEqual({
      error: expect.stringContaining('delivery, pickup or in_store'),
    });
  });

  it('knows a delivery charge from other one-off lines', () => {
    expect(DELIVERY_WORDS.test('Delivery to Lekki')).toBe(true);
    expect(DELIVERY_WORDS.test('Shipping')).toBe(true);
    expect(DELIVERY_WORDS.test('Gift wrap')).toBe(false);
    expect(DELIVERY_WORDS.test('Installation')).toBe(false);
  });

  it('describes it as the order page does', () => {
    expect(describeDelivery('shipping', null, 5000, 'NGN')).toBe(
      'Delivery · ₦5,000.00',
    );
    expect(describeDelivery('pickup', 'Pickup - Lekki', 0, 'NGN')).toBe(
      'Pickup - Lekki',
    );
    expect(describeDelivery('in_store', null, 0, 'NGN')).toBe('In store');
    expect(describeDelivery(null, null, 0, 'NGN')).toBe('Not set');
  });
});

describe('the location rule on order cards', () => {
  // Without a browser agent, assertCanActAt lets the request through as an
  // old app; the cards are web admin only, so it must always apply.
  it('checks as the web admin, so the rule is never skipped', async () => {
    const assertCanActAt = jest.fn().mockResolvedValue(undefined);
    await canActOnOrder({ assertCanActAt } as any, SCOPE, {
      originInventoryLocationId: 'loc-1',
    } as any);
    const [, agent, location] = assertCanActAt.mock.calls[0];
    expect(isBrowser(agent)).toBe(true);
    expect(location).toBe('loc-1');
  });

  it('refuses an order at a location the person does not work at', async () => {
    const assertCanActAt = jest.fn().mockRejectedValue(new Error('no'));
    expect(
      await canActOnOrder({ assertCanActAt } as any, SCOPE, {
        originInventoryLocationId: 'loc-2',
      } as any),
    ).toBe(false);
  });
});

describe('order and quote numbers', () => {
  it("never takes one kind's number for another's", () => {
    const orders = ['order', 'orders', 'no'];
    expect(samePrefix('ORD-000005', 'ORD-000005', orders)).toBe(true);
    expect(samePrefix('5', 'ORD-000005', orders)).toBe(true);
    expect(samePrefix('order 5', 'ORD-000005', orders)).toBe(true);
    expect(samePrefix('#5', 'ORD-000005', orders)).toBe(true);
    expect(samePrefix('QT-000005', 'ORD-000005', orders)).toBe(false);
    expect(samePrefix('ORD-000017', 'QT-000017', ['quote'])).toBe(false);
  });
});
