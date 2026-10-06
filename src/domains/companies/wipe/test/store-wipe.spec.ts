import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { orderForWipe } from '../company-wipe';
import { storeBlockers, wipeStore, wipeStoreRows } from '../store-wipe';
import { loadSchemaSnapshot, restrictViolations } from './schema-snapshot';

describe('store wipe against the current schema', () => {
  const { columns, edges } = loadSchemaSnapshot();
  const storeTables = [...columns]
    .filter(([name, cols]) => cols.has('store_id') && name !== 'stores')
    .map(([name]) => name);

  it('clears the rows outside the store that restrict its rows first', () => {
    const blockers = storeBlockers(new Set(storeTables), edges).map(
      (b) => `${b.child}.${b.childColumn} → ${b.parent}`,
    );
    expect(blockers).toEqual(
      expect.arrayContaining([
        'cart_items.product_id → products',
        'cart_items.variant_id → product_variants',
        'bundle_components.component_product_id → products',
        'bundle_items.component_variant_id → product_variants',
        'inventory_transfers.from_location_id → inventory_locations',
        'inventory_transfers.to_location_id → inventory_locations',
      ]),
    );
  });

  /**
   * Every table the store's delete reaches, by its own rows or by
   * cascade, is emptied only once nothing restricting it is left. A new
   * RESTRICT key that breaks that fails here, not in the support app.
   */
  it('orders the store tables with no restrict violations', () => {
    const order = [...orderForWipe(storeTables, edges), 'stores'];
    const cleared = new Set(
      storeBlockers(new Set(storeTables), edges).map(
        (b) => `${b.child}.${b.childColumn}`,
      ),
    );
    expect(restrictViolations(order, edges, cleared)).toEqual([]);
  });

  it('finds files through columns that exist', () => {
    const need: [string, string][] = [
      ['media', 'storage_key'],
      ['product_images', 'storage_key'],
      ['product_images', 'product_id'],
      ['invoice_documents', 'storage_key'],
      ['invoice_documents', 'invoice_id'],
      ['payment_receipts', 'pdf_storage_key'],
      ['invoices', 'store_id'],
      ['products', 'store_id'],
      ['user_store_access', 'store_id'],
      ['users', 'company_role_id'],
      ['company_roles', 'name'],
    ];
    const missing = need.filter(([t, c]) => !columns.get(t)?.has(c));
    expect(missing).toEqual([]);
  });
});

describe('wipeStoreRows', () => {
  it('clears blockers, then the store tables in order, then the store', async () => {
    const dialect = new PgDialect();
    const sent: { sql: string; params: unknown[] }[] = [];
    const replies = [
      // Tables with a store_id, then the foreign keys.
      { rows: [{ name: 'products' }, { name: 'stores' }, { name: 'carts' }] },
      {
        rows: [
          {
            child: 'cart_items',
            parent: 'products',
            rule: 'r',
            childColumn: 'product_id',
            parentColumn: 'id',
          },
        ],
      },
    ];
    const tx: any = {
      execute: jest.fn(async (query: SQL) => {
        sent.push(dialect.sqlToQuery(query));
        return replies.shift() ?? { rows: [], rowCount: 2 };
      }),
    };

    const result = await wipeStoreRows(tx, 's1');

    const deletes = sent.slice(2).map((q) => q.sql.replace(/\s+/g, ' ').trim());
    expect(deletes).toEqual([
      'DELETE FROM "cart_items" WHERE "product_id" IN ( SELECT "id" FROM "products" WHERE store_id = $1 )',
      'DELETE FROM "carts" WHERE store_id = $1',
      'DELETE FROM "products" WHERE store_id = $1',
      'DELETE FROM stores WHERE id = $1',
    ]);
    expect(sent.slice(2).every((q) => q.params[0] === 's1')).toBe(true);
    expect(result).toEqual({ tables: 3, rows: 8 });
  });
});

describe('wipeStore', () => {
  function setup() {
    const calls: string[] = [];
    const login = { id: 'u9', email: 'laura@example.com' };
    // In order: the store's own logins, its file keys, then the wipe.
    const replies = [
      { rows: [login] },
      { rows: [{ key: 'a.jpg' }, { key: null }] },
    ];
    const tx: any = {
      execute: jest.fn(
        async () => replies.shift() ?? { rows: [], rowCount: 1 },
      ),
      delete: jest.fn(() => ({
        where: jest.fn(async () => {
          calls.push('delete logins');
        }),
      })),
    };
    const db: any = {
      transaction: jest.fn(async (fn: (t: unknown) => unknown) => {
        const out = await fn(tx);
        calls.push('commit');
        return out;
      }),
    };
    const aws: any = {
      deleteKeys: jest.fn(async (keys: string[]) => {
        calls.push(`delete keys ${keys.join(',')}`);
        return keys.length;
      }),
      deletePrefix: jest.fn(async (prefix: string) => {
        calls.push(`delete ${prefix}`);
        return 1;
      }),
    };
    const cache: any = { bumpCompanyVersion: jest.fn(async () => 1) };
    const logger = { warn: jest.fn() };
    return { calls, db, aws, cache, logger };
  }

  it("deletes the store's logins with it, then its files once committed", async () => {
    const { calls, db, aws, cache, logger } = setup();
    const result = await wipeStore(
      { db, aws, cache, logger },
      { id: 's1', companyId: 'c1' },
    );

    expect(calls).toEqual([
      'delete logins',
      'commit',
      'delete keys a.jpg',
      'delete u9/',
      'delete laura@example.com/',
    ]);
    expect(result.logins).toEqual(['laura@example.com']);
    expect(result.files).toBe(3);
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('c1');
  });

  it("doesn't touch files when the wipe fails", async () => {
    const { db, aws, cache, logger } = setup();
    db.transaction.mockRejectedValueOnce(new Error('violates foreign key'));
    await expect(
      wipeStore({ db, aws, cache, logger }, { id: 's1', companyId: 'c1' }),
    ).rejects.toThrow('violates foreign key');
    expect(aws.deleteKeys).not.toHaveBeenCalled();
  });

  it("logs files that won't delete instead of failing the wipe", async () => {
    const { db, aws, cache, logger } = setup();
    aws.deleteKeys.mockRejectedValueOnce(new Error('S3 is down'));
    await expect(
      wipeStore({ db, aws, cache, logger }, { id: 's1', companyId: 'c1' }),
    ).resolves.toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('S3 is down'),
    );
  });
});
