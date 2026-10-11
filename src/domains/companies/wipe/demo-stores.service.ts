import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, stores } from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { storeOnlyLogins, wipeStore, type StoreWipeResult } from './store-wipe';

export type DemoStore = {
  id: string;
  name: string;
  slug: string;
  companyName: string;
  /** Its primary address, or the first one it has. */
  domain: string | null;
  products: number;
  orders: number;
  /** Logins that only reach this store; a wipe deletes them too. */
  logins: string[];
  createdAt: string;
  /** Set when it was deleted in admin; its data stays until it's wiped. */
  deletedAt: string | null;
};

/**
 * The demo stores, for the support app: listing the stores in SalesCenta's
 * demo company and wiping them. Only a store in a demo company can be
 * wiped; a real merchant's store never.
 */
@Injectable()
export class DemoStoresService {
  private readonly logger = new Logger(DemoStoresService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
    private readonly cache: CacheService,
  ) {}

  /** Every store in a demo company, newest first. */
  async listDemoStores(): Promise<DemoStore[]> {
    const res = await this.db.execute(sql`
      SELECT s.id, s.name, s.slug, s.company_id AS "companyId",
        c.name AS "companyName",
        s.created_at AS "createdAt", s.deleted_at AS "deletedAt",
        (SELECT d.domain FROM store_domains d
          WHERE d.store_id = s.id AND d.deleted_at IS NULL
          ORDER BY d.is_primary DESC, d.created_at
          LIMIT 1) AS domain,
        (SELECT count(*)::int FROM products p
          WHERE p.store_id = s.id AND p.deleted_at IS NULL) AS products,
        (SELECT count(*)::int FROM orders o WHERE o.store_id = s.id) AS orders
      FROM stores s
      JOIN companies c ON c.id = s.company_id
      WHERE c.is_demo = true
      ORDER BY s.created_at DESC
    `);
    const rows = res.rows as (Omit<DemoStore, 'logins'> & {
      companyId: string;
    })[];
    return Promise.all(
      rows.map(async ({ companyId, ...store }) => ({
        ...store,
        logins: (await storeOnlyLogins(this.db, companyId, store.id)).map(
          (l) => l.email,
        ),
      })),
    );
  }

  /**
   * `confirmSlug` must match the store's slug: the support app asks for
   * it, so a wipe is never one stray click on the wrong row.
   */
  async wipeDemoStore(
    storeId: string,
    confirmSlug: string,
    wipedBy: string,
  ): Promise<StoreWipeResult & { slug: string }> {
    const [store] = await this.db
      .select({
        id: stores.id,
        slug: stores.slug,
        companyId: stores.companyId,
        isDemo: companies.isDemo,
      })
      .from(stores)
      .innerJoin(companies, eq(companies.id, stores.companyId))
      .where(eq(stores.id, storeId))
      .execute();

    if (!store) throw new NotFoundException('Store not found');
    if (!store.isDemo) {
      throw new ForbiddenException(
        'Only demo stores can be wiped. This store belongs to a real merchant.',
      );
    }
    if (confirmSlug.trim().toLowerCase() !== store.slug.toLowerCase()) {
      throw new BadRequestException(
        `Type the store's slug (${store.slug}) to confirm.`,
      );
    }

    const result = await wipeStore(
      { db: this.db, aws: this.aws, cache: this.cache, logger: this.logger },
      { id: store.id, companyId: store.companyId },
    );
    this.logger.log(
      `Demo store ${store.slug} (${store.id}) wiped by ${wipedBy}: ${result.rows} rows across ${result.tables} tables, ${result.files} files, ${result.logins.length} logins`,
    );
    return { ...result, slug: store.slug };
  }
}
