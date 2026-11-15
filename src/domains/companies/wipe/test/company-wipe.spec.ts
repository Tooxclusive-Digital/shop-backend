import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  companyFilePrefixes,
  orderForWipe,
  wipeCompany,
  wipeCompanyRows,
} from '../company-wipe';
import { loadSchemaSnapshot, restrictViolations } from './schema-snapshot';

describe('orderForWipe', () => {
  it('empties a table that restricts its parent before the parent', () => {
    const order = orderForWipe(
      ['invoices', 'invoice_lines'],
      [{ child: 'invoice_lines', parent: 'invoices', rule: 'r' }],
    );
    expect(order).toEqual(['invoice_lines', 'invoices']);
  });

  it('also empties it before any table whose delete cascades to the parent', () => {
    // Deleting stores cascades to products, which cart_items restricts.
    const order = orderForWipe(
      ['stores', 'products', 'cart_items'],
      [
        { child: 'products', parent: 'stores', rule: 'c' },
        { child: 'cart_items', parent: 'products', rule: 'r' },
      ],
    );
    expect(order.indexOf('cart_items')).toBeLessThan(order.indexOf('stores'));
    expect(order.indexOf('cart_items')).toBeLessThan(order.indexOf('products'));
  });

  it('ignores cascade and set-null links, self-references and outside tables', () => {
    const order = orderForWipe(
      ['b', 'a'],
      [
        { child: 'a', parent: 'b', rule: 'c' },
        { child: 'b', parent: 'a', rule: 'n' },
        { child: 'a', parent: 'a', rule: 'r' },
        { child: 'platform_posts', parent: 'a', rule: 'r' },
      ],
    );
    expect(order).toEqual(['a', 'b']);
  });

  it('puts a cycle last rather than dropping tables', () => {
    const order = orderForWipe(
      ['x', 'y', 'z'],
      [
        { child: 'x', parent: 'y', rule: 'r' },
        { child: 'y', parent: 'x', rule: 'r' },
      ],
    );
    expect(order).toEqual(['z', 'x', 'y']);
  });

  /**
   * The real schema, from the latest Drizzle snapshot: a new RESTRICT key
   * that can't be ordered fails here, not on a merchant's Delete Account.
   */
  it('orders the current schema with no restrict violations', () => {
    const { columns, edges } = loadSchemaSnapshot();
    const tables = [...columns]
      .filter(([name, cols]) => cols.has('company_id') && name !== 'companies')
      .map(([name]) => name);

    const order = orderForWipe(tables, edges);
    expect(new Set(order)).toEqual(new Set(tables));
    expect(restrictViolations(order, edges)).toEqual([]);
  });
});

describe('wipeCompanyRows', () => {
  it("deletes store-only rows, each table's rows in order, then the company, and counts them", async () => {
    const dialect = new PgDialect();
    const sent: { sql: string; params: unknown[] }[] = [];
    const replies = [
      // The company tables, then the foreign keys, as Postgres lists them.
      {
        rows: [
          { name: 'invoices' },
          { name: 'companies' },
          { name: 'invoice_lines' },
        ],
      },
      { rows: [{ child: 'invoice_lines', parent: 'invoices', rule: 'r' }] },
      // The tables with a store_id: one keyed only by store.
      {
        rows: [
          { name: 'blog_posts' },
          { name: 'invoices' },
          { name: 'stores' },
        ],
      },
    ];
    const tx: any = {
      execute: jest.fn(async (query: SQL) => {
        sent.push(dialect.sqlToQuery(query));
        return replies.shift() ?? { rows: [], rowCount: 3 };
      }),
    };

    const result = await wipeCompanyRows(tx, 'c1');

    const deletes = sent.slice(3);
    expect(deletes.map((q) => q.sql)).toEqual([
      'DELETE FROM "blog_posts" WHERE store_id IN (SELECT id FROM stores WHERE company_id = $1)',
      'DELETE FROM "invoice_lines" WHERE company_id = $1',
      'DELETE FROM "invoices" WHERE company_id = $1',
      'DELETE FROM companies WHERE id = $1',
    ]);
    expect(deletes.every((q) => q.params[0] === 'c1')).toBe(true);
    expect(result).toEqual({ tables: 4, rows: 12 });
  });
});

describe('companyFilePrefixes', () => {
  it("covers the company's upload folders and each user's", () => {
    expect(
      companyFilePrefixes('c1', [
        { id: 'u1', email: 'Ada@Shop.com' },
        { id: 'u2', email: null },
      ]),
    ).toEqual([
      'companies/c1/',
      'company-c1/',
      'c1/',
      'u1/',
      'ada@shop.com/',
      'u2/',
    ]);
  });
});

describe('wipeCompany', () => {
  const people = [{ id: 'u1', email: 'owner@shop.com' }];

  function setup() {
    const calls: string[] = [];
    const tx = {
      execute: jest.fn(async () => ({ rows: [], rowCount: 1 })),
    };
    const db: any = {
      select: () => ({
        from: () => ({
          where: () => ({ execute: async () => people }),
        }),
      }),
      transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => {
        calls.push('transaction');
        return fn(tx);
      }),
    };
    const aws: any = {
      deletePrefix: jest.fn(async (prefix: string) => {
        calls.push(`delete ${prefix}`);
        if (prefix === 'company-c1/') throw new Error('S3 is down');
        return 2;
      }),
    };
    const cache: any = { bumpCompanyVersion: jest.fn(async () => 1) };
    const logger = { warn: jest.fn() };
    return { calls, tx, db, aws, cache, logger };
  }

  it('deletes the rows in a transaction, then the files, then drops the cache', async () => {
    const { calls, db, aws, cache, logger } = setup();
    const result = await wipeCompany({ db, aws, cache, logger }, 'c1');

    expect(calls[0]).toBe('transaction');
    expect(calls.slice(1)).toEqual([
      'delete companies/c1/',
      'delete company-c1/',
      'delete c1/',
      'delete u1/',
      'delete owner@shop.com/',
    ]);
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('c1');
    // Four prefixes deleted two files each; one failed.
    expect(result.files).toBe(8);
  });

  it("logs a file prefix that won't delete instead of failing the wipe", async () => {
    const { db, aws, cache, logger } = setup();
    await expect(
      wipeCompany({ db, aws, cache, logger }, 'c1'),
    ).resolves.toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('company-c1/'),
    );
  });

  it("doesn't touch files when the row delete fails", async () => {
    const { db, aws, cache, logger } = setup();
    db.transaction.mockRejectedValueOnce(new Error('violates foreign key'));
    await expect(wipeCompany({ db, aws, cache, logger }, 'c1')).rejects.toThrow(
      'violates foreign key',
    );
    expect(aws.deletePrefix).not.toHaveBeenCalled();
  });
});
