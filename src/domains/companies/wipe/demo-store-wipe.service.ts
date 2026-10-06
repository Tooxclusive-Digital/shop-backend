import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, stores } from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { wipeStore, type StoreWipeResult } from './store-wipe';

/**
 * Wiping demo stores from the support app. Only a store in SalesCenta's
 * demo company can be wiped this way; a real merchant's store never.
 */
@Injectable()
export class DemoStoreWipeService {
  private readonly logger = new Logger(DemoStoreWipeService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
    private readonly cache: CacheService,
  ) {}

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
