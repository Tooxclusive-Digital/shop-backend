/**
 * Blog post addresses are per store (migration 0176): two stores can both
 * have /blog/summer-sale, one store can't have it twice.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { BlogService } from 'src/domains/blog/blog.service';
import { BlogPostStatus } from 'src/domains/blog/input/create-blog-post.type';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('Blog slugs per store', () => {
  let pool: Pool;
  let t: TwoTenants;
  let blog: BlogService;
  const storeA = randomUUID();
  const storeB = randomUUID();
  const slug = `summer-sale-${randomUUID().slice(0, 6)}`;

  const post = (storeId: string, user: { id: string; companyId: string }) =>
    blog.create(
      user as any,
      {
        storeId,
        title: 'Summer sale',
        slug,
        content: '<p>Everything 20% off.</p>',
        status: BlogPostStatus.DRAFT,
      },
      '127.0.0.1',
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
    for (const [id, companyId] of [
      [storeA, t.a.companyId],
      [storeB, t.b.companyId],
    ]) {
      await pool.query(
        `INSERT INTO stores (id, company_id, name, slug, default_currency)
         VALUES ($1, $2, 'Shop', $3, 'NGN')`,
        [id, companyId, `shop-${id.slice(0, 8)}`],
      );
    }
    blog = new BlogService(
      drizzle(pool, { schema }) as any,
      { bumpCompanyVersion: jest.fn() } as any,
      { logAction: jest.fn() } as any,
      {} as any,
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM blog_posts WHERE store_id = ANY($1)`, [
      [storeA, storeB],
    ]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  it('lets two stores use the same slug', async () => {
    await expect(
      post(storeA, { id: t.a.userId, companyId: t.a.companyId }),
    ).resolves.toBeDefined();
    await expect(
      post(storeB, { id: t.b.userId, companyId: t.b.companyId }),
    ).resolves.toBeDefined();
  });

  it('refuses the same slug twice in one store', async () => {
    await expect(
      post(storeA, { id: t.a.userId, companyId: t.a.companyId }),
    ).rejects.toThrow('Slug already exists');
  });

  it('is enforced by the database too', async () => {
    await expect(
      pool.query(
        `INSERT INTO blog_posts (id, store_id, title, slug, content, status)
         VALUES ($1, $2, 'Again', $3, '', 'draft')`,
        [randomUUID(), storeA, slug],
      ),
    ).rejects.toThrow(/blog_posts_store_slug_uq/);
  });
});
