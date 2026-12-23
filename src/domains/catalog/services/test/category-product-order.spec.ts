import { PgDialect } from 'drizzle-orm/pg-core';
import { ProductsService } from '../products.service';

/**
 * A category's products come newest first, unless the storefront asks for
 * the order the merchant dragged and pinned them into.
 */
describe('ProductsService.listCollectionProductsByCategorySlug order', () => {
  const orderedBy = async (order?: 'category') => {
    let terms: any[] = [];
    // Every step of the query builder returns itself; the category lookup
    // resolves first, then the product ids (none, so it stops there).
    const results: any[][] = [
      [{ id: 'cat', name: 'Women', slug: 'women' }],
      [],
    ];
    const query: any = {};
    for (const step of [
      'select',
      'from',
      'leftJoin',
      'where',
      'limit',
      'offset',
    ])
      query[step] = () => query;
    query.orderBy = (...t: any[]) => {
      terms = t;
      return query;
    };
    query.execute = async () => results.shift() ?? [];
    query.query = { categories: { findFirst: async () => undefined } };

    const svc = Object.create(ProductsService.prototype) as ProductsService;
    const keys: string[][] = [];
    Object.assign(svc, {
      db: query,
      cache: {
        getOrSetVersioned: (_: string, key: string[], load: () => unknown) => {
          keys.push(key);
          return load();
        },
      },
      getStoreCurrency: async () => 'NGN',
    });
    await svc.listCollectionProductsByCategorySlug('co', 'store', 'women', {
      order,
    });
    const dialect = new PgDialect();
    return {
      sql: terms.map((t) => dialect.sqlToQuery(t).sql),
      key: keys[0].join('|'),
    };
  };

  it('is newest first by default', async () => {
    const { sql } = await orderedBy();
    expect(sql).toEqual(['"products"."created_at" DESC']);
  });

  it("follows the merchant's pins and places when asked", async () => {
    const { sql } = await orderedBy('category');
    expect(sql[0]).toMatch(/placed\.pinned[\s\S]*DESC NULLS LAST$/);
    expect(sql[1]).toMatch(/placed\.position[\s\S]*ASC NULLS LAST$/);
    expect(sql[2]).toBe('"products"."created_at" DESC');
  });

  it('caches the two orders apart', async () => {
    const [a, b] = [await orderedBy(), await orderedBy('category')];
    expect(a.key).not.toBe(b.key);
  });
});
