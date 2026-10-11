/**
 * Crons, and the payouts sync that runs on start, only run in production.
 * A local backend points at the production database, so a dev server running
 * them too would repeat every job (renewals, reminders, Paystack syncs).
 * SCHEDULED_JOBS=on or off overrides this either way.
 */
export function scheduledJobsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const override = env.SCHEDULED_JOBS?.trim().toLowerCase();
  if (override === 'on') return true;
  if (override === 'off') return false;
  return env.NODE_ENV === 'production';
}
