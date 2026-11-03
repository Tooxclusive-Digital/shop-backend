import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { refreshStoreDomainHosts } from './store-domain-hosts';

const REFRESH_MS = 60_000;

/**
 * Keeps the CORS list of store domains current on every instance. A plain
 * timer rather than @Interval: scheduled jobs only run where they're
 * enabled, and every instance answers CORS.
 */
@Injectable()
export class StoreDomainHostsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreDomainHostsService.name);
  private timer?: NodeJS.Timeout;

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  // Awaited before the app listens, so custom domains pass from the first
  // request. A failed load keeps the last list (empty at boot) rather than
  // stopping the app; the env allow-list still applies.
  async onModuleInit() {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async refresh() {
    try {
      await refreshStoreDomainHosts(this.db);
    } catch (err: any) {
      this.logger.warn(`Store domains for CORS not loaded: ${err?.message}`);
    }
  }
}
