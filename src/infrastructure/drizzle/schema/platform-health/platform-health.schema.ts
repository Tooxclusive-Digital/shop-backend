import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * How each scheduled job last went: one row per job, overwritten on every
 * run, so a job that runs each minute doesn't grow a table. Written by
 * TrackJob, read by the support app's Health page.
 */
export const scheduledJobRuns = pgTable('scheduled_job_runs', {
  /** A JobKey (infrastructure/schedule/job-catalogue.ts). */
  job: varchar('job', { length: 64 }).primaryKey(),
  firstRunAt: timestamp('first_run_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** When it last finished. A job that hangs never updates this. */
  lastRunAt: timestamp('last_run_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastDurationMs: integer('last_duration_ms').notNull(),
  /** ok, or error when it threw or logged an error on the way. */
  lastStatus: varchar('last_status', { length: 16 })
    .$type<'ok' | 'error'>()
    .notNull(),
  lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
  /** The latest error, kept after later runs go well. */
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  errorsInARow: integer('errors_in_a_row').notNull().default(0),
});

export type HealthItem = {
  ref: string;
  companyId: string | null;
  company: string | null;
  label: string;
  amountMinor: number | null;
  currency: string | null;
  since: string | null;
};

/** What each health check last found: one row per check, overwritten. */
export const healthCheckResults = pgTable('health_check_results', {
  /** A HealthCheck key (domains/platform/health/health-checks.ts). */
  check: varchar('check_key', { length: 64 }).primaryKey(),
  status: varchar('status', { length: 16 })
    .$type<'ok' | 'found' | 'failed'>()
    .notNull(),
  foundCount: integer('found_count').notNull().default(0),
  /** The first of what it found, for the page. */
  items: jsonb('items').$type<HealthItem[]>().notNull().default([]),
  /** What the owners have been emailed about, so nothing is sent twice. */
  emailedRefs: jsonb('emailed_refs').$type<string[]>().notNull().default([]),
  /** Why the check itself couldn't run. */
  error: text('error'),
  /** When it started finding something; null while it's fine. */
  foundSince: timestamp('found_since', { withTimezone: true }),
  checkedAt: timestamp('checked_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
