import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, users } from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { wipeCompany } from 'src/domains/companies/wipe/company-wipe';
import { DemoPolicyService } from '../demo-policy.service';
import { DEMO_OWNER_EMAIL } from '../demo-rules';
import { DemoSeedService } from './demo-seed.service';

/** pg advisory lock key: one rebuild at a time, across every instance. */
const RESET_LOCK = 717_001;

export type DemoResetResult =
  | { status: 'rebuilt'; companyId: string; products: number; ms: number }
  | { status: 'busy' };

/**
 * Throws away the public demo store and builds it again, so each day's
 * visitors start from the same Ìtura (docs/demo/plan.md). Nightly at 03:00
 * Lagos time, and on demand from the support app.
 *
 * Only ever deletes companies flagged public_demo. If the demo login
 * belongs to a company that isn't flagged, it stops rather than guess.
 */
@Injectable()
export class DemoResetService {
  private readonly logger = new Logger(DemoResetService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
    private readonly cache: CacheService,
    private readonly policy: DemoPolicyService,
    private readonly seed: DemoSeedService,
  ) {}

  @Cron('0 3 * * *', { name: 'public-demo-reset', timeZone: 'Africa/Lagos' })
  async nightly(): Promise<void> {
    try {
      const r = await this.reset();
      if (r.status === 'rebuilt') {
        this.logger.log(`[DemoReset] Rebuilt Ìtura in ${r.ms} ms`);
      }
    } catch (err) {
      this.logger.error(
        `[DemoReset] Nightly rebuild failed: ${(err as Error).message}`,
        (err as Error).stack,
      );
    }
  }

  async reset(): Promise<DemoResetResult> {
    // The transaction only holds the lock; the work runs on the pool.
    return this.db.transaction(async (tx) => {
      const res = await tx.execute(
        sql`SELECT pg_try_advisory_xact_lock(${RESET_LOCK}) AS ok`,
      );
      const ok = (res.rows[0] as { ok?: boolean } | undefined)?.ok === true;
      if (!ok) return { status: 'busy' as const };
      return this.rebuild();
    });
  }

  private async rebuild(): Promise<DemoResetResult> {
    const started = Date.now();

    const [owner] = await this.db
      .select({ companyId: users.companyId, publicDemo: companies.publicDemo })
      .from(users)
      .innerJoin(companies, eq(companies.id, users.companyId))
      .where(eq(users.email, DEMO_OWNER_EMAIL))
      .limit(1)
      .execute();
    if (owner && !owner.publicDemo) {
      throw new Error(
        `${DEMO_OWNER_EMAIL} belongs to company ${owner.companyId}, which isn't the public demo. Not touching it.`,
      );
    }

    const old = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.publicDemo, true))
      .execute();
    for (const { id } of old) {
      await wipeCompany(
        { db: this.db, aws: this.aws, cache: this.cache, logger: this.logger },
        id,
      );
    }
    this.policy.forget();

    const built = await this.seed.build();
    this.policy.forget();
    return { status: 'rebuilt', ...built, ms: Date.now() - started };
  }
}
