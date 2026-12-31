import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, eq, gt } from 'drizzle-orm';
import { sameEmail } from '../email-match';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  campaignEvents,
  customers,
  subscribers,
} from 'src/infrastructure/drizzle/schema';

// Resend does not tell us "bounced" before we send — it only tells us after,
// via the campaign webhook, which already writes a `campaignEvents` row with
// eventType: 'bounced'. This sweep is what actually stops us from repeatedly
// re-mailing the same bad address on every future campaign: it walks new
// bounce events and flips a suppression flag, which campaign-audience.service
// then excludes from every future send.
@Injectable()
export class CampaignBounceSuppressionCronService {
  private readonly logger = new Logger(
    CampaignBounceSuppressionCronService.name,
  );

  // In-memory high-water mark — fine for a single-instance backend; if this
  // service ever runs on more than one instance, move this to a persisted
  // cursor (e.g. a settings row) so instances don't restart from scratch.
  private lastProcessedAt: Date = new Date(0);

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  @Cron('0 */6 * * *')
  @TrackJob('campaign-bounces')
  async runBounceSuppressionSweep(): Promise<void> {
    this.logger.log(
      '[CampaignBounceSuppressionCron] Running bounce suppression sweep...',
    );
    try {
      await this.sweep();
    } catch (err: any) {
      this.logger.error(
        `[CampaignBounceSuppressionCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sweep(): Promise<void> {
    const since = this.lastProcessedAt;

    const bounces = await this.db
      .select({
        companyId: campaignEvents.companyId,
        recipientEmail: campaignEvents.recipientEmail,
        createdAt: campaignEvents.createdAt,
      })
      .from(campaignEvents)
      .where(
        and(
          eq(campaignEvents.eventType, 'bounced'),
          gt(campaignEvents.createdAt, since),
        ),
      )
      .execute();

    if (bounces.length === 0) return;

    // de-dupe per company+email — several bounce rows can point at the same
    // address (e.g. retried sends, or several campaigns hitting a dead inbox)
    const seen = new Set<string>();
    let suppressed = 0;

    for (const bounce of bounces) {
      const email = bounce.recipientEmail?.toLowerCase().trim();
      if (!email) continue;

      const key = `${bounce.companyId}:${email}`;
      if (seen.has(key)) continue;
      seen.add(key);

      await this.db
        .update(customers)
        .set({
          emailBounced: true,
          emailBouncedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(customers.companyId, bounce.companyId),
            sameEmail(customers.billingEmail, email),
          ),
        )
        .execute();

      await this.db
        .update(subscribers)
        .set({ status: 'bounced', updatedAt: new Date() })
        .where(
          and(
            eq(subscribers.companyId, bounce.companyId),
            sameEmail(subscribers.email, email),
          ),
        )
        .execute();

      suppressed += 1;
    }

    const maxCreatedAt = bounces.reduce(
      (max, b) => (b.createdAt > max ? b.createdAt : max),
      since,
    );
    this.lastProcessedAt = maxCreatedAt;

    this.logger.log(
      `[CampaignBounceSuppressionCron] Suppressed ${suppressed} address(es) from ${bounces.length} bounce event(s).`,
    );
  }
}
