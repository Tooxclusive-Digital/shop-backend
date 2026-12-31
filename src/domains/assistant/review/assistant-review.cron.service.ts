import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { AssistantReviewEmailService } from 'src/domains/notification/email/services/assistant-review-email.service';
import { AssistantReviewService } from './assistant-review.service';
import { plainText, triedLines } from './assistant-review.rules';

// How the kinds of card read in the email.
const KIND_LABEL: Record<string, string> = {
  price_change: 'Prices',
  stock_adjustment: 'Stock',
  product_copy: 'Product copy and names',
  product_status: 'Publish, draft, archive',
  product_categories: 'Categories',
  main_photo: 'Main photo',
  add_variant: 'New variant',
  create_product: 'New product',
  record_payment: 'Payments',
  fulfil_orders: 'Sending out',
  cancel_orders: 'Cancelling orders',
  create_customer: 'New customer',
  update_customer: 'Customer details',
  create_order: 'New order',
  create_quote: 'New quote',
  convert_quote: 'Quote to order',
  edit_order: 'Order changes',
  order_delivery: 'Delivery',
  edit_quote: 'Quote changes',
  send_quote: 'Sending quotes',
};

/** Flagged conversations listed in one email; the rest are counted. */
const MAX_LISTED = 25;
const TIMEZONE = 'Africa/Lagos';

/**
 * Each morning, the last 24 hours of AI Assistant conversations, flagged by
 * rules (no AI) and emailed to the SalesCenta team, with what became of each
 * kind of card. Nothing is sent on a day nobody used it. Production only,
 * like every cron (scheduledJobsEnabled).
 */
@Injectable()
export class AssistantReviewCronService {
  private readonly logger = new Logger(AssistantReviewCronService.name);

  constructor(
    private readonly review: AssistantReviewService,
    private readonly email: AssistantReviewEmailService,
  ) {}

  // 06:00 UTC is 07:00 in Lagos.
  @Cron('0 6 * * *')
  @TrackJob('assistant-review')
  async sendDailyReview(): Promise<void> {
    try {
      await this.run(new Date());
    } catch (err: any) {
      this.logger.error(
        `AI Assistant review failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  /** The review for the 24 hours before `until`; false if there was none. */
  async run(until: Date): Promise<boolean> {
    const since = new Date(until.getTime() - 24 * 60 * 60_000);
    const r = await this.review.collect(since, until);
    if (!r.turns && !r.cards.length) return false;

    const day = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: TIMEZONE,
    }).format(since);
    const at = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: TIMEZONE,
    });

    await this.email.send({
      day,
      turns: r.turns,
      flaggedCount: r.flagged.length,
      flagged: r.flagged.slice(0, MAX_LISTED).map((t) => ({
        at: at.format(t.createdAt),
        storeName: t.storeName,
        personName: t.personName,
        question: t.question,
        reply: plainText(t.reply),
        flags: t.flags.map((f) => f.text),
        tried: triedLines(t.toolCalls),
        logId: t.logId,
      })),
      cards: r.cards.map((c) => ({
        ...c,
        label: KIND_LABEL[c.kind] ?? c.kind,
      })),
    });
    return true;
  }
}
