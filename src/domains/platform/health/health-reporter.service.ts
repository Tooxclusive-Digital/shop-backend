import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { HealthGroup } from './health-checks';
import { HealthView, PlatformHealthService } from './platform-health.service';
import { watchesWorker } from './worker-watch.service';

const SEND_EVERY_MS = 5 * 60_000;
const SEND_TIMEOUT_MS = 15_000;
const HEALTH_URL = 'https://support.salescenta.com/admin/health';
const ERROR_LENGTH = 200;

const GROUPS: Record<HealthGroup, string> = {
  money: 'Money',
  stock: 'Stock',
  plans: 'Plans',
  messages: 'Messages',
  links: 'Connections',
};

/**
 * What Centa Control is sent. Counts and names of checks and jobs only: what
 * was found, and whose it is, stays on the Health page.
 */
export function healthReport(view: HealthView) {
  return {
    link: HEALTH_URL,
    link_name: 'support',
    checked_at: view.checkedAt,
    checks: view.checks.map((c) => ({
      key: c.key,
      group: GROUPS[c.group],
      title: c.title,
      means: c.means,
      status: c.status,
      count: c.count,
      since: c.foundSince,
    })),
    jobs: view.jobs.map((j) => ({
      key: j.key,
      name: j.label,
      does: j.does,
      every: j.every,
      state: j.state,
      last_run_at: j.lastRunAt,
      last_ms: j.lastDurationMs,
      // The first line says what went wrong. A failed query lists what it
      // was given on the lines after it.
      last_error: j.lastError?.split('\n')[0].slice(0, ERROR_LENGTH) ?? null,
      last_error_at: j.lastErrorAt,
    })),
  };
}

/** Where reports go: beside the logs, with the same token. Null is nowhere. */
export function reportsTo(
  env: NodeJS.ProcessEnv = process.env,
): { url: string; token: string } | null {
  const token = env.LOGTAIL_SOURCE_TOKEN;
  const host = env.LOGTAIL_INGEST_HOST;
  if (!watchesWorker(env) || !token || !host) return null;
  return { url: `https://${host}/health-report`, token };
}

/**
 * Tells Centa Control how the jobs and checks are doing, every five minutes.
 * It runs here rather than on the worker, so that a worker that has stopped
 * shows as late jobs instead of as silence.
 */
@Injectable()
export class HealthReporterService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HealthReporterService.name);
  private timer?: NodeJS.Timeout;
  private failing = false;

  constructor(private readonly health: PlatformHealthService) {}

  onModuleInit() {
    const to = reportsTo();
    if (!to) return;
    void this.send(to);
    this.timer = setInterval(() => void this.send(to), SEND_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Never throws. Says so once when it stops getting through. */
  async send(to: { url: string; token: string }): Promise<void> {
    try {
      const report = healthReport(await this.health.view());
      const res = await fetch(to.url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${to.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!res.ok) {
        const said = await res.text();
        throw new Error(`answered ${res.status} ${said.slice(0, 200)}`);
      }
      if (this.failing) this.logger.log('Health reports are going out again');
      this.failing = false;
    } catch (err: any) {
      if (!this.failing) {
        this.logger.warn(`Health report not sent: ${err?.message}`);
      }
      this.failing = true;
    }
  }
}
