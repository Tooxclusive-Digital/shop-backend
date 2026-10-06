import { eq } from 'drizzle-orm';
import type { db as Db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies } from 'src/infrastructure/drizzle/schema';

/**
 * SalesCenta's demo company holds a store per prospect, and now and then a
 * login for one, so it skips the plan's store and team-member limits.
 */
export async function isDemoCompany(db: Db, companyId: string) {
  const [company] = await db
    .select({ isDemo: companies.isDemo })
    .from(companies)
    .where(eq(companies.id, companyId))
    .execute();
  return company?.isDemo === true;
}
