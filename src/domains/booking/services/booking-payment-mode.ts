import { and, eq, sql } from 'drizzle-orm';
import type { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  storefrontOverrides,
  storefrontThemes,
} from 'src/infrastructure/drizzle/schema';

/**
 * The booking themes take payment to book (docs/booking-themes/plan.md,
 * step 5): a booking is paid online or confirmed by the merchant, never
 * "book now, pay later". Andrea and the shop themes keep instant booking.
 */
export const PAY_TO_BOOK_THEME_KEYS = ['calla', 'clair'];

/** Whether the store's site is on a pay-to-book theme (published, else draft). */
export async function storeUsesPayToBookTheme(
  database: DbType,
  companyId: string,
  storeId: string,
): Promise<boolean> {
  const [row] = await database
    .select({ key: storefrontThemes.key })
    .from(storefrontOverrides)
    .innerJoin(
      storefrontThemes,
      eq(storefrontThemes.id, storefrontOverrides.themeId),
    )
    .where(
      and(
        eq(storefrontOverrides.companyId, companyId),
        eq(storefrontOverrides.storeId, storeId),
      ),
    )
    .orderBy(sql`(${storefrontOverrides.status} = 'published') desc`)
    .limit(1)
    .execute();

  return !!row && PAY_TO_BOOK_THEME_KEYS.includes(row.key);
}
