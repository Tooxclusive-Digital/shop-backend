/**
 * A product's dimensions diagram, against a real database: setting it
 * writes both columns, replacing it deletes the old file, removing it
 * clears them, and another company's product is out of reach. S3 is
 * faked; the key checks themselves are covered by the unit tests.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ProductSpecsService } from 'src/domains/catalog/services/product-specs.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('dimensions diagram', () => {
  let pool: Pool;
  let specs: ProductSpecsService;
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const storeId = randomUUID();
  const productId = randomUUID();

  const aws = {
    assertObjectExists: jest.fn().mockResolvedValue(true),
    moveObject: jest.fn(({ toKey }: { toKey: string }) =>
      Promise.resolve({ key: toKey, url: `https://bucket.test/${toKey}` }),
    ),
    deleteKeys: jest.fn().mockResolvedValue(1),
  };

  const upload = (name: string) =>
    `companies/${companyId}/products/tmp/${randomUUID()}-${name}`;

  const columns = async () =>
    (
      await pool.query(
        `SELECT dimensions_image_url AS url, dimensions_image_storage_key AS key
           FROM products WHERE id = $1`,
        [productId],
      )
    ).rows[0];

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    specs = new ProductSpecsService(
      drizzle(pool, { schema }) as any,
      { bumpCompanyVersion: jest.fn() } as any,
      { logAction: jest.fn() } as any,
      aws as any,
    );

    const name = `${E2E_MARKER}-dimensions-${randomUUID().slice(0, 8)}`;
    for (const id of [companyId, otherCompanyId]) {
      await pool.query(
        `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
        [id, `${name}-${id.slice(0, 4)}`],
      );
    }
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-store`],
    );
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Arden Bed Frame', 'arden-bed-frame')`,
      [productId, companyId, storeId],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = ANY($1)`, [
      [companyId, otherCompanyId],
    ]);
    await cleanupTenants(pool);
    await closePool();
  });

  beforeEach(() => aws.deleteKeys.mockClear());

  it('starts with no diagram', async () => {
    expect(await specs.getDimensionsImage(companyId, productId)).toBeNull();
  });

  it('saves the upload under the product', async () => {
    const saved = await specs.setDimensionsImage(companyId, productId, {
      key: upload('diagram.webp'),
      mimeType: 'image/webp',
    });

    const row = await columns();
    expect(row.key).toMatch(
      new RegExp(`^companies/${companyId}/products/${productId}/dimensions/`),
    );
    expect(row.url).toBe(saved.url);
    expect(await specs.getDimensionsImage(companyId, productId)).toEqual({
      url: saved.url,
    });
    expect(aws.deleteKeys).not.toHaveBeenCalled();
  });

  it('deletes the file it replaces', async () => {
    const before = await columns();
    await specs.setDimensionsImage(companyId, productId, {
      key: upload('diagram-v2.png'),
      mimeType: 'image/png',
    });

    const after = await columns();
    expect(after.key).not.toBe(before.key);
    expect(after.key).toMatch(/\.png$/);
    expect(aws.deleteKeys).toHaveBeenCalledWith([before.key]);
  });

  it('is out of reach for another company', async () => {
    await expect(
      specs.getDimensionsImage(otherCompanyId, productId),
    ).rejects.toThrow(/not found/i);
    await expect(
      specs.removeDimensionsImage(otherCompanyId, productId),
    ).rejects.toThrow(/not found/i);
    expect((await columns()).url).not.toBeNull();
  });

  it('clears both columns on removal', async () => {
    const before = await columns();
    await specs.removeDimensionsImage(companyId, productId);

    expect(await columns()).toEqual({ url: null, key: null });
    expect(aws.deleteKeys).toHaveBeenCalledWith([before.key]);
  });
});
