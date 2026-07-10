import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { apiUsage } from 'src/infrastructure/drizzle/schema';

@Injectable()
export class ApiUsageService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  static currentPeriod(): string {
    return new Date().toISOString().slice(0, 7); // "YYYY-MM"
  }

  /**
   * Atomically increment this month's call counter and return the new count.
   */
  async increment(companyId: string): Promise<number> {
    const period = ApiUsageService.currentPeriod();

    const [row] = await this.db
      .insert(apiUsage)
      .values({ companyId, period, callCount: 1 })
      .onConflictDoUpdate({
        target: [apiUsage.companyId, apiUsage.period],
        set: {
          callCount: sql`${apiUsage.callCount} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ callCount: apiUsage.callCount })
      .execute();

    return row.callCount;
  }
}
