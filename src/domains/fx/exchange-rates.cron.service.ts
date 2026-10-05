import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { scheduledJobsEnabled } from 'src/infrastructure/schedule/scheduled-jobs';
import { ExchangeRatesService } from './exchange-rates.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Refreshes display-currency rates once a day, and once on start-up when
 * there are none yet or they're more than a day old — so a fresh deploy
 * doesn't wait until tomorrow morning to show converted prices.
 */
@Injectable()
export class ExchangeRatesCronService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExchangeRatesCronService.name);

  constructor(private readonly rates: ExchangeRatesService) {}

  @Cron('15 6 * * *')
  async refreshDaily() {
    await this.rates.refresh();
  }

  onApplicationBootstrap() {
    // Same gate as the @Cron jobs: only the instance that runs scheduled
    // work fetches, not every web instance on every boot.
    if (!scheduledJobsEnabled()) return;

    void (async () => {
      try {
        const last = await this.rates.lastFetchedAt();
        if (!last || Date.now() - last.getTime() > DAY_MS) {
          await this.rates.refresh();
        }
      } catch (err: any) {
        this.logger.error(
          `Start-up exchange rate check failed: ${err?.message ?? err}`,
        );
      }
    })();
  }
}
