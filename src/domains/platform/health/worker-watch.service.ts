import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { healthCheckResults } from 'src/infrastructure/drizzle/schema';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { JobRunsService } from 'src/infrastructure/schedule/job-runs.service';
import { scheduledJobsEnabled } from 'src/infrastructure/schedule/scheduled-jobs';
import { HealthReportEmailService } from 'src/domains/notification/email/services/health-report-email.service';
import { PlatformHealthService } from './platform-health.service';
import { workerIsQuiet } from './health-rules';

const LOOK_EVERY_MS = 5 * 60_000;
/** Two in a row: after an outage the worker needs a minute to run again. */
const QUIET_LOOKS = 2;
// The row that says whether the owners have been told.
const WORKER_ROW = 'worker';

/**
 * Only where the jobs run somewhere else: in production, on an instance
 * that has them switched off. A laptop has them off too, but it reads the
 * live database and mustn't send anything.
 */
export function watchesWorker(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && !scheduledJobsEnabled(env);
}

/**
 * Emails the owners when the worker stops. The morning health checks can't:
 * they run on the worker, so they stop with it. A plain timer rather than
 * @Interval, as scheduled jobs don't run on this instance.
 */
@Injectable()
export class WorkerWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerWatchService.name);
  private timer?: NodeJS.Timeout;
  private quietLooks = 0;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jobRuns: JobRunsService,
    private readonly health: PlatformHealthService,
    private readonly email: HealthReportEmailService,
  ) {}

  onModuleInit() {
    if (!watchesWorker()) return;
    this.timer = setInterval(() => {
      this.look().catch((err: any) =>
        this.logger.error(`Couldn't check the worker: ${err?.message}`),
      );
    }, LOOK_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async look(now = new Date()): Promise<void> {
    const lastRun = await this.jobRuns.latestRunAt();
    if (!workerIsQuiet(lastRun, now)) {
      this.quietLooks = 0;
      if (await this.markRunning(now)) this.logger.log('The worker is back');
      return;
    }
    this.quietLooks += 1;
    if (this.quietLooks < QUIET_LOOKS) return;

    const owners = await this.health.ownerEmails();
    if (!owners.length) {
      this.logger.warn('The worker has stopped, but no owner to email');
      return;
    }
    if (!(await this.markStopped(lastRun!, now))) return;
    try {
      await this.email.sendWorkerStopped(owners, { lastRun: lastRun! });
      this.logger.warn('The worker has stopped; emailed the owners');
    } catch (err) {
      // Not told after all, so the next look tries again.
      await this.markRunning(now);
      throw err;
    }
  }

  /** True for the one instance that gets to send the email. */
  private async markStopped(lastRun: Date, now: Date): Promise<boolean> {
    const stopped = {
      status: 'found' as const,
      foundCount: 1,
      foundSince: lastRun,
      checkedAt: now,
    };
    const rows = await this.db
      .insert(healthCheckResults)
      .values({ check: WORKER_ROW, ...stopped })
      .onConflictDoUpdate({
        target: healthCheckResults.check,
        set: stopped,
        setWhere: ne(healthCheckResults.status, 'found'),
      })
      .returning({ check: healthCheckResults.check })
      .execute();
    return rows.length > 0;
  }

  /** True when it had been marked as stopped. */
  private async markRunning(now: Date): Promise<boolean> {
    const rows = await this.db
      .update(healthCheckResults)
      .set({ status: 'ok', foundCount: 0, foundSince: null, checkedAt: now })
      .where(
        and(
          eq(healthCheckResults.check, WORKER_ROW),
          eq(healthCheckResults.status, 'found'),
        ),
      )
      .returning({ check: healthCheckResults.check })
      .execute();
    return rows.length > 0;
  }
}
