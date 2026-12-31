import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  adminUsers,
  healthCheckResults,
  HealthItem,
} from 'src/infrastructure/drizzle/schema';
import {
  JOBS,
  JobInfo,
  JobKey,
} from 'src/infrastructure/schedule/job-catalogue';
import { JobRunsService } from 'src/infrastructure/schedule/job-runs.service';
import { scheduledJobsEnabled } from 'src/infrastructure/schedule/scheduled-jobs';
import { HealthReportEmailService } from 'src/domains/notification/email/services/health-report-email.service';
import type { HealthReportProblem } from 'src/domains/notification/email/templates/health-report.html';
import { HEALTH_CHECKS, HealthCheck, HealthGroup } from './health-checks';
import { JobRunRow, JobState, jobState, notYetEmailed } from './health-rules';

export type HealthCheckView = {
  key: string;
  group: HealthGroup;
  title: string;
  means: string;
  todo: string;
  /** waiting: not run yet. failed: the check itself couldn't run. */
  status: 'ok' | 'found' | 'failed' | 'waiting';
  count: number;
  items: HealthItem[];
  error: string | null;
  foundSince: Date | null;
  checkedAt: Date | null;
};

export type HealthJobView = {
  key: string;
  label: string;
  does: string;
  every: string;
  state: JobState;
  lastRunAt: Date | null;
  lastOkAt: Date | null;
  lastDurationMs: number | null;
  lastError: string | null;
  lastErrorAt: Date | null;
};

export type HealthView = {
  /** False where scheduled jobs are switched off (anywhere but live). */
  jobsOn: boolean;
  checkedAt: Date | null;
  checks: HealthCheckView[];
  jobs: HealthJobView[];
};

type Found = {
  check: HealthCheck;
  /** Null when the check itself couldn't run. */
  items: HealthItem[] | null;
  count: number;
  error: string | null;
};

/** Kept for the page; the count says how many there are in all. */
const ITEMS_KEPT = 50;
/** Read per check: enough to tell a new one from yesterday's. */
const READ_LIMIT = 500;
/** Listed under each problem in the email. */
const EMAIL_ITEMS = 5;
const CHECK_TIMEOUT = '20s';

const COULD_NOT_RUN = 'could-not-run';
// The row that remembers which jobs the owners were told about.
const JOBS_ROW = 'scheduled-jobs';

/** Jobs in trouble, for the email. Several stopping at once is usually one
 * cause, so they're one entry. */
function jobProblems(jobs: HealthJobView[]): HealthReportProblem[] {
  return (['late', 'error'] as const).flatMap((state) => {
    const some = jobs.filter((j) => j.state === state);
    if (!some.length) return [];
    const late = state === 'late';
    if (some.length === 1) {
      const [job] = some;
      return {
        title: `${late ? 'Job not running' : 'Job had an error'}: ${job.label}`,
        means: late ? job.does : (job.lastError ?? job.does),
        count: 1,
        items: [],
      };
    }
    return {
      title: late ? 'Jobs not running' : 'Jobs that had an error',
      means: late
        ? 'These should have run by now.'
        : 'Open Health to see what each one said.',
      count: some.length,
      items: some.slice(0, EMAIL_ITEMS).map((job) => ({
        company: null,
        label: job.label,
        amountMinor: null,
        currency: null,
      })),
    };
  });
}

/**
 * Watches SalesCenta itself for the support app's Health page: checks the
 * data for things that should never be there, and that every scheduled job
 * is running. It only ever reads what it checks; putting something right is
 * a person's decision.
 */
@Injectable()
export class PlatformHealthService {
  private readonly logger = new Logger(PlatformHealthService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jobRuns: JobRunsService,
    private readonly email: HealthReportEmailService,
  ) {}

  async view(now = new Date()): Promise<HealthView> {
    const [rows, jobs] = await Promise.all([this.savedRows(), this.jobs(now)]);

    const checks = HEALTH_CHECKS.map((c): HealthCheckView => {
      const row = rows.get(c.key);
      return {
        key: c.key,
        group: c.group,
        title: c.title,
        means: c.means,
        todo: c.todo,
        status: row?.status ?? 'waiting',
        count: row?.foundCount ?? 0,
        items: row?.items ?? [],
        error: row?.error ?? null,
        foundSince: row?.foundSince ?? null,
        checkedAt: row?.checkedAt ?? null,
      };
    });

    // The oldest, so "checked at" is true of every check on the page.
    const times = checks.flatMap((c) => (c.checkedAt ? [+c.checkedAt] : []));
    return {
      jobsOn: scheduledJobsEnabled(),
      checkedAt: times.length ? new Date(Math.min(...times)) : null,
      checks,
      jobs,
    };
  }

  /** Runs every check and saves what it found. Emails nobody. */
  async runChecks(now = new Date()): Promise<Found[]> {
    const found: Found[] = [];
    // One at a time: nobody is waiting on this, and the database is shared
    // with every shop.
    for (const check of HEALTH_CHECKS) {
      const result = await this.runCheck(check);
      found.push(result);
      await this.save(result, now);
    }
    return found;
  }

  /**
   * The morning run: checks everything, then tells the owners what is new.
   * Something they've already been emailed about isn't sent again unless it
   * goes away and comes back. Returns how many problems were in the email.
   */
  async runAndNotify(now = new Date()): Promise<number> {
    const found = await this.runChecks(now);
    const [rows, jobs] = await Promise.all([this.savedRows(), this.jobs(now)]);

    const problems: HealthReportProblem[] = [];
    const told = new Map<string, string[]>();

    for (const f of found) {
      const before = rows.get(f.check.key)?.emailedRefs ?? [];
      const refs = f.items
        ? f.items.map((i) => i.ref)
        : // Couldn't look, so what was there before may still be.
          [...before.filter((r) => r !== COULD_NOT_RUN), COULD_NOT_RUN];
      told.set(f.check.key, refs);

      const fresh = new Set(notYetEmailed(refs, before));
      if (!fresh.size) continue;
      const items = (f.items ?? []).filter((i) => fresh.has(i.ref));
      problems.push(
        f.items
          ? {
              title: f.check.title,
              means: f.check.means,
              count: fresh.size,
              items: items.slice(0, EMAIL_ITEMS),
            }
          : {
              title: `Couldn't check: ${f.check.title}`,
              means: f.error ?? 'The check stopped with an error.',
              count: 1,
              items: [],
            },
      );
    }

    const troubled = jobs.filter(
      (j) => j.state === 'late' || j.state === 'error',
    );
    told.set(
      JOBS_ROW,
      troubled.map((j) => j.key),
    );
    const newJobs = new Set(
      notYetEmailed(
        troubled.map((j) => j.key),
        rows.get(JOBS_ROW)?.emailedRefs ?? [],
      ),
    );
    problems.push(...jobProblems(troubled.filter((j) => newJobs.has(j.key))));

    if (problems.length) {
      const owners = await this.ownerEmails();
      if (!owners.length) {
        this.logger.warn('Health problems found, but no owner to email');
        return 0;
      }
      // Remembered only once it's sent, so a failed send is tried tomorrow.
      await this.email.send(owners, { problems });
    }
    await this.remember(told, now);
    return problems.length;
  }

  private async runCheck(check: HealthCheck): Promise<Found> {
    try {
      const rows = await this.db.transaction(
        async (tx) => {
          await tx.execute(
            sql.raw(`SET LOCAL statement_timeout = '${CHECK_TIMEOUT}'`),
          );
          const res: any = await tx.execute(sql`
            WITH found AS (${check.query})
            SELECT f.ref, f.company_id, c.name AS company, f.label,
                   f.amount_minor, f.currency, f.since,
                   (count(*) OVER ())::int AS total
            FROM found f
            LEFT JOIN companies c ON c.id = f.company_id
            WHERE f.company_id IS NULL
               OR (NOT c.is_demo AND c.deleted_at IS NULL)
            ORDER BY f.since DESC NULLS LAST, f.ref
            LIMIT ${READ_LIMIT}
          `);
          return (res.rows ?? res) as any[];
        },
        // The database itself refuses if a check ever tries to write.
        { accessMode: 'read only' },
      );
      return {
        check,
        count: Number(rows[0]?.total ?? 0),
        error: null,
        items: rows.map((r) => ({
          ref: String(r.ref),
          companyId: r.company_id ?? null,
          company: r.company ?? null,
          label: String(r.label),
          amountMinor: r.amount_minor == null ? null : Number(r.amount_minor),
          currency: r.currency ?? null,
          since: r.since ? new Date(r.since).toISOString() : null,
        })),
      };
    } catch (err: any) {
      const error = String(err?.cause?.message ?? err?.message ?? err);
      this.logger.error(`Health check ${check.key} couldn't run: ${error}`);
      return { check, items: null, count: 0, error: error.slice(0, 300) };
    }
  }

  private async save(f: Found, now: Date) {
    const status = f.items === null ? 'failed' : f.count ? 'found' : 'ok';
    const values = {
      status,
      foundCount: f.count,
      items: (f.items ?? []).slice(0, ITEMS_KEPT),
      error: f.error,
      checkedAt: now,
    } as const;
    await this.db
      .insert(healthCheckResults)
      .values({
        check: f.check.key,
        ...values,
        foundSince: status === 'found' ? now : null,
      })
      .onConflictDoUpdate({
        target: healthCheckResults.check,
        set: {
          ...values,
          foundSince:
            status === 'ok'
              ? null
              : status === 'found'
                ? sql`COALESCE(${healthCheckResults.foundSince}, ${now.toISOString()}::timestamptz)`
                : sql`${healthCheckResults.foundSince}`,
        },
      })
      .execute();
  }

  private async remember(told: Map<string, string[]>, now: Date) {
    for (const [check, emailedRefs] of told) {
      await this.db
        .insert(healthCheckResults)
        .values({ check, status: 'ok', emailedRefs, checkedAt: now })
        .onConflictDoUpdate({
          target: healthCheckResults.check,
          set: { emailedRefs },
        })
        .execute();
    }
  }

  private async savedRows() {
    const rows = await this.db.select().from(healthCheckResults).execute();
    return new Map(rows.map((r) => [r.check, r]));
  }

  private async jobs(now: Date): Promise<HealthJobView[]> {
    const runs = await this.jobRuns.list();
    const byJob = new Map<string, JobRunRow>(runs.map((r) => [r.job, r]));
    const trackedSince = runs.length
      ? new Date(Math.min(...runs.map((r) => +r.firstRunAt)))
      : null;

    return (Object.entries(JOBS) as [JobKey, JobInfo][]).map(([key, info]) => {
      const run = byJob.get(key);
      return {
        key,
        label: info.label,
        does: info.does,
        every: info.every,
        state: jobState(info, run, trackedSince, now),
        lastRunAt: run?.lastRunAt ?? null,
        lastOkAt: run?.lastOkAt ?? null,
        lastDurationMs: run?.lastDurationMs ?? null,
        lastError: run?.lastError ?? null,
        lastErrorAt: run?.lastErrorAt ?? null,
      };
    });
  }

  private async ownerEmails(): Promise<string[]> {
    const rows = await this.db
      .select({ email: adminUsers.email })
      .from(adminUsers)
      .where(eq(adminUsers.role, 'owner'))
      .execute();
    return rows.map((r) => r.email);
  }
}
