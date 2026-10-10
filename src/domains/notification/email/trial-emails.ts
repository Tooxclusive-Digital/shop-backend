import { and, eq } from 'drizzle-orm';
import { companySettings } from 'src/infrastructure/drizzle/schema';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';

/**
 * A company setting that silences the automated trial emails (the day-2
 * onboarding email, the trial-ending reminder and the trial-ended notice)
 * for a merchant SalesCenta is onboarding by hand. Set from the support
 * app. Verification and the welcome still go: they're sent at signup,
 * before anyone could set it.
 */
export const TRIAL_EMAILS_MUTED_SETTING_KEY =
  'notifications.trial_emails_muted';

export async function areTrialEmailsMuted(
  database: db,
  companyId: string,
): Promise<boolean> {
  const [row] = await database
    .select({ value: companySettings.value })
    .from(companySettings)
    .where(
      and(
        eq(companySettings.companyId, companyId),
        eq(companySettings.key, TRIAL_EMAILS_MUTED_SETTING_KEY),
      ),
    )
    .limit(1)
    .execute();
  return row?.value === true;
}
