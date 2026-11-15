import { Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies } from 'src/infrastructure/drizzle/schema';

/** How long an answer about a company is trusted before asking again. */
const TTL_MS = 60_000;

/**
 * Answers "is this the public demo?" cheaply enough to ask on every
 * request and before every email. The demo company is rebuilt nightly
 * with a new id, so answers are cached briefly, never for good.
 */
@Injectable()
export class DemoPolicyService {
  private readonly known = new Map<string, { demo: boolean; at: number }>();

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async isPublicDemo(companyId: string | null | undefined): Promise<boolean> {
    if (!companyId) return false;
    const hit = this.known.get(companyId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.demo;

    const [row] = await this.db
      .select({ publicDemo: companies.publicDemo })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();
    const demo = row?.publicDemo === true;
    this.known.set(companyId, { demo, at: Date.now() });
    if (this.known.size > 5_000) this.known.clear();
    return demo;
  }

  /** The current demo company, or null before the first build. */
  async publicDemoCompanyId(): Promise<string | null> {
    const [row] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.publicDemo, true))
      .orderBy(desc(companies.createdAt))
      .limit(1)
      .execute();
    return row?.id ?? null;
  }

  /** Forget cached answers (after a rebuild). */
  forget() {
    this.known.clear();
  }
}
