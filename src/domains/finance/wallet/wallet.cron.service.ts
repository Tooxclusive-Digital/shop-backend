import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { MerchantWalletService } from './merchant-wallet.service';
import { WalletPayoutsService } from './wallet-payouts.service';

/**
 * The wallet's schedule. Like every @Cron here, these only fire where
 * scheduled jobs run (production; see scheduled-jobs.ts).
 */
@Injectable()
export class WalletCronService {
  private readonly logger = new Logger(WalletCronService.name);

  constructor(
    private readonly wallet: MerchantWalletService,
    private readonly payouts: WalletPayoutsService,
  ) {}

  // Daily, before the weekly run below reads what's available.
  @Cron('0 3 * * *')
  @TrackJob('wallet-release')
  async releaseDue() {
    await this.run('release', () => this.wallet.releaseDue());
  }

  // Mondays at 07:00 UTC (08:00 in Lagos): runs wait for approval, so they
  // land at the start of a working week.
  @Cron('0 7 * * 1')
  @TrackJob('wallet-payout-runs')
  async createRuns() {
    await this.run('payout runs', () => this.payouts.createRuns());
  }

  // Transfers whose webhook never arrived.
  @Cron('*/30 * * * *')
  @TrackJob('wallet-transfers')
  async reconcile() {
    await this.run('reconcile', () => this.payouts.reconcileProcessing());
  }

  private async run(name: string, job: () => Promise<unknown>) {
    try {
      await job();
    } catch (err) {
      this.logger.error(
        `[WalletCron] ${name} failed`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
