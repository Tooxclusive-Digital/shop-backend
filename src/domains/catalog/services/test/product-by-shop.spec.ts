import { and, eq, isNull, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { products } from 'src/infrastructure/drizzle/schema';
import { BundleAvailabilityService } from '../bundle-availability.service';
import { ProductsService } from '../products.service';

/**
 * Two shops in one account can both have a "linen-shirt", so a shopper's
 * lookup by slug has to name the shop as well as the account.
 */
describe('finding a product by its slug', () => {
  /** What a service asks the database for, as SQL. */
  const lookup = async (
    service: { prototype: object },
    find: (svc: any) => Promise<unknown>,
  ) => {
    let where: any;
    const svc = Object.create(service.prototype);
    svc.db = {
      query: {
        products: {
          findFirst: async (q: any) => {
            where =
              typeof q.where === 'function'
                ? q.where(products, { and, eq, isNull, sql })
                : q.where;
          },
        },
      },
    };
    await expect(find(svc)).rejects.toThrow(/not found/i);
    return new PgDialect().sqlToQuery(where);
  };

  it.each([
    [
      'a product',
      ProductsService,
      (svc: ProductsService) =>
        svc.getProductWithRelationsBySlug('co', 'shop-b', 'linen-shirt'),
    ],
    [
      'a bundle',
      BundleAvailabilityService,
      (svc: BundleAvailabilityService) =>
        svc.getBundleDetailBySlug('co', 'shop-b', 'linen-shirt'),
    ],
  ])('only finds %s in the shop asked', async (_, service, find) => {
    const { sql: text, params } = await lookup(service, find);
    expect(text).toContain('"products"."store_id" = ');
    expect(params).toEqual(
      expect.arrayContaining(['co', 'shop-b', 'linen-shirt']),
    );
  });
});
