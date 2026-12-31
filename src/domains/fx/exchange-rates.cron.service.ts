import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { ExchangeRatesService } from './exchange-rates.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Refreshes display-currency rates once a day, and once on start-up when
 * there are none yet or they're more than a day old — so a fresh deploy
 * doesn't wait until tomorrow morning to show converted prices.
 *
 * The daily @Cron only fires where scheduled jobs run (ScheduleModule is
 * registered there alone). The start-up refresh is deliberately NOT gated
 * the same way: it is one request that only writes rates, so it's safe in
 * any environment — including local development, where the scheduled-
 * jobs switch must stay off because it would also start every other job
 * (emails, reconciliation) against whatever database .env points at.
 * Several instances booting together cost one request each, at most once
 * a day, well inside the provider's free plan.
 */
@Injectable()
export class ExchangeRatesCronService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExchangeRatesCronService.name);

  constructor(private readonly rates: ExchangeRatesService) {}

  @Cron('15 6 * * *')
  @TrackJob('exchange-rates')
  async refreshDaily() {
    await this.rates.refresh();
  }

  onApplicationBootstrap() {
    // Off in unit and e2e tests, which have no key and no network.
    if (process.env.NODE_ENV === 'test') return;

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
