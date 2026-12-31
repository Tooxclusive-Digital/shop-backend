import type { JobInfo } from 'src/infrastructure/schedule/job-catalogue';
import type { scheduledJobRuns } from 'src/infrastructure/drizzle/schema';

export type JobRunRow = typeof scheduledJobRuns.$inferSelect;

/**
 * ok; late: hasn't finished when it should have; error: its last run had
 * one; waiting: no run recorded yet, and none due.
 */
export type JobState = 'ok' | 'late' | 'error' | 'waiting';

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;

/**
 * How a job is doing now. `trackedSince` is when any job was first
 * recorded: one that has never run is only late once it has had its chance.
 *
 * A job that runs many times a day gets three goes before one error counts:
 * a provider that didn't answer once has usually answered by the next run.
 */
export function jobState(
  info: JobInfo,
  run: JobRunRow | undefined,
  trackedSince: Date | null,
  now: Date,
): JobState {
  const minutesSince = (d: Date) => (now.getTime() - d.getTime()) / MINUTE;

  if (!run) {
    return trackedSince && minutesSince(trackedSince) > info.lateAfter
      ? 'late'
      : 'waiting';
  }
  if (minutesSince(run.lastRunAt) > info.lateAfter) return 'late';
  const allowed = info.lateAfter < DAY_MINUTES ? 3 : 1;
  return run.errorsInARow >= allowed ? 'error' : 'ok';
}

/**
 * Whether the worker looks stopped: some jobs run each minute, so the latest
 * run of any job is seldom more than a minute old. Null is nothing recorded
 * yet, which says nothing either way.
 */
export function workerIsQuiet(lastRun: Date | null, now: Date): boolean {
  return !!lastRun && now.getTime() - lastRun.getTime() > 15 * MINUTE;
}

/** What the owners haven't been told about yet. */
export function notYetEmailed(found: string[], emailed: string[]): string[] {
  const told = new Set(emailed);
  return found.filter((ref) => !told.has(ref));
}
