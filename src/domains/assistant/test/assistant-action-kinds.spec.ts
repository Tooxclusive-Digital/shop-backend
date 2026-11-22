// Some catalog services reach modules that use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { PriceChangeAction } from '../actions/kinds/price-change.action';
import { CreateProductAction } from '../actions/kinds/create-product.action';
import { AddVariantAction } from '../actions/kinds/add-variant.action';
import { ProductStatusAction } from '../actions/kinds/product-status.action';
import { MainPhotoAction } from '../actions/kinds/main-photo.action';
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
});
