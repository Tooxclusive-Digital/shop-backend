import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { desc, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { scheduledJobRuns } from 'src/infrastructure/drizzle/schema';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { scheduledJobsEnabled } from './scheduled-jobs';
import { JobRun, setJobRecorder } from './track-job';

/** Keeps how each scheduled job last went (scheduled_job_runs). */
@Injectable()
export class JobRunsService implements OnModuleInit {
  private readonly logger = new Logger(JobRunsService.name);
  private warned = false;

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  onModuleInit() {
    if (scheduledJobsEnabled()) setJobRecorder((run) => this.record(run));
  }

  /** Never throws: not being able to note a run mustn't fail the job. */
  async record(run: JobRun): Promise<void> {
    const failed = run.error !== null;
    try {
      await this.db
        .insert(scheduledJobRuns)
        .values({
          job: run.job,
          firstRunAt: run.finishedAt,
          lastRunAt: run.finishedAt,
          lastDurationMs: run.durationMs,
          lastStatus: failed ? 'error' : 'ok',
          lastOkAt: failed ? null : run.finishedAt,
          lastError: run.error,
          lastErrorAt: failed ? run.finishedAt : null,
          errorsInARow: failed ? 1 : 0,
        })
        .onConflictDoUpdate({
          target: scheduledJobRuns.job,
          set: {
            lastRunAt: run.finishedAt,
            lastDurationMs: run.durationMs,
            lastStatus: failed ? 'error' : 'ok',
            ...(failed
              ? {
                  lastError: run.error,
                  lastErrorAt: run.finishedAt,
                  errorsInARow: sql`${scheduledJobRuns.errorsInARow} + 1`,
                }
              : { lastOkAt: run.finishedAt, errorsInARow: 0 }),
          },
        })
        .execute();
      this.warned = false;
    } catch (err: any) {
      // Once, not every minute (before the migration has run, say).
      if (!this.warned) {
        this.logger.warn(`Couldn't record job runs: ${err?.message ?? err}`);
        this.warned = true;
      }
    }
  }

  /** When any job last finished; null before the first is recorded. */
  async latestRunAt(): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: scheduledJobRuns.lastRunAt })
      .from(scheduledJobRuns)
      .orderBy(desc(scheduledJobRuns.lastRunAt))
      .limit(1)
      .execute();
    return row?.at ?? null;
  }

  list() {
    return this.db.select().from(scheduledJobRuns).execute();
  }
}
