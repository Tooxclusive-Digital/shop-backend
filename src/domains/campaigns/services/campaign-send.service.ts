// src/domains/campaigns/services/campaign-send.service.ts
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { campaignEvents } from 'src/infrastructure/drizzle/schema';
import { CampaignService } from './campaigns.service';
import { CampaignAudienceService } from './campaign-audience.service';
import { EmailSenderConfigService } from './email-sender-config.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { EMAIL_CREDIT_COST } from 'src/domains/subscriptions/credits/inputs/credits.types';
import { ResendProvider } from 'src/domains/notification/email/resend.provider';
import { CampaignUnsubscribeService } from './campaign-unsubscribe.service';
import { CampaignRenderService } from './campaign-render.service';
import { hasContent, readCampaignContent } from '../content/campaign-content';
import { storeReplyTo } from 'src/domains/notification/email/store-reply-to';
import { SendingDomainsService } from 'src/domains/notification/email/services/sending-domains.service';
import {
  formatFrom,
  storeFrom,
} from 'src/domains/notification/email/services/email-sender.service';

@Injectable()
export class CampaignSendService {
  private readonly logger = new Logger(CampaignSendService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly resend: ResendProvider,
    private readonly campaignService: CampaignService,
    private readonly audience: CampaignAudienceService,
    private readonly emailConfig: EmailSenderConfigService,
    private readonly credits: CreditService,
    private readonly unsubscribe: CampaignUnsubscribeService,
    private readonly renderer: CampaignRenderService,
    private readonly domains: SendingDomainsService,
  ) {}

  /**
   * The campaign's From: the address in Settings › Email when its domain is
   * verified for sending, else the same name on hello@salescenta.com, so a
   * domain that has lost its verification doesn't fail the whole send.
   */
  private async campaignFrom(config: {
    fromName: string;
    fromEmail: string;
  }): Promise<string> {
    if (await this.domains.canSendFrom(config.fromEmail)) {
      return formatFrom(config.fromName, config.fromEmail);
    }
    this.logger.warn(
      `${config.fromEmail} isn't verified for sending; sending from salescenta.com instead`,
    );
    return storeFrom(config.fromName);
  }

  /** The email as sent, with {{unsubscribeUrl}} left to fill per person. */
  private async renderForSend(campaign: {
    id: string;
    companyId: string;
    storeId: string;
    contentJson: string | null;
    subject: string;
    previewText: string | null;
  }): Promise<string> {
    if (!hasContent(readCampaignContent(campaign.contentJson))) {
      throw new BadRequestException(
        'This email has nothing in it yet. Add a block before sending.',
      );
    }
    const { html } = await this.renderer.render({
      companyId: campaign.companyId,
      storeId: campaign.storeId,
      campaignId: campaign.id,
      contentJson: campaign.contentJson,
      subject: campaign.subject,
      previewText: campaign.previewText,
    });
    return html;
  }

  // -----------------------
  // SEND TEST
  // No credit debit — single email to actor
  // -----------------------
  async sendTest(companyId: string, campaignId: string, toEmail: string) {
    const campaign = await this.campaignService.getById(companyId, campaignId);
    const config = await this.emailConfig.getConfigOrThrow(
      companyId,
      campaign.storeId,
    );
    // Replies to a campaign go to the shop, not the sending address.
    const replyTo = await storeReplyTo(this.db, campaign.storeId).catch(
      () => undefined,
    );

    const html = fillUnsubscribe(await this.renderForSend(campaign), '#');
    const from = await this.campaignFrom(config);

    try {
      const result = await this.resend.client.emails.send({
        from,
        replyTo,
        to: [toEmail],
        subject: `[TEST] ${campaign.subject}`,
        html,
      });

      const resendMessageId = (result as any)?.data?.id ?? null;

      if (resendMessageId) {
        await this.db
          .insert(campaignEvents)
          .values({
            companyId,
            campaignId,
            recipientEmail: toEmail,
            resendMessageId,
            eventType: 'sent',
          })
          .execute();
      } else {
        this.logger.warn(
          `[sendTest] No message id returned from Resend — webhook events won't be tracked for this test send`,
        );
      }

      return { success: true, sentTo: toEmail };
    } catch (err) {
      this.logger.error(`[sendTest] Resend send failed`, err);
      throw new BadRequestException(
        `Test send failed: ${(err as Error).message}`,
      );
    }
  }

  // -----------------------
  // SEND NOW
  // -----------------------
  async sendNow(companyId: string, campaignId: string) {
    const campaign = await this.campaignService.getById(companyId, campaignId);

    // ── Guards ──────────────────────────────────────────────
    if (!['draft', 'scheduled'].includes(campaign.status)) {
      throw new BadRequestException(
        `Cannot send a campaign with status: ${campaign.status}`,
      );
    }

    const config = await this.emailConfig.getConfigOrThrow(
      companyId,
      campaign.storeId,
    );
    // Replies to a campaign go to the shop, not the sending address.
    const replyTo = await storeReplyTo(this.db, campaign.storeId).catch(
      () => undefined,
    );

    // ── Resolve audience ────────────────────────────────────
    const { emails, count } = await this.audience.resolve(
      companyId,
      campaign.storeId,
      campaign.audienceType,
    );

    if (count === 0) {
      throw new BadRequestException(
        'No recipients found for this audience. Make sure subscribers or customers with marketing opt-in exist.',
      );
    }

    // ── Render, before anything is claimed or charged ───────
    const html = await this.renderForSend(campaign);

    // ── Claim it, so a second click or the scheduler can't send it too ──
    const claimed = await this.campaignService.claimForSending(
      companyId,
      campaignId,
    );
    if (!claimed) {
      throw new BadRequestException('This campaign is already being sent.');
    }

    // ── Credit check + debit (atomic) ───────────────────────
    const creditCost = count * EMAIL_CREDIT_COST;
    try {
      await this.credits.debit(
        companyId,
        creditCost,
        'email',
        'campaign',
        campaignId,
      );
    } catch (err) {
      await this.campaignService.releaseClaim(
        companyId,
        campaignId,
        campaign.status as 'draft' | 'scheduled',
      );
      throw err;
    }

    // ── Batch send via Resend ───────────────────────────────
    const from = await this.campaignFrom(config);
    try {
      const BATCH_SIZE = 100;
      const chunks = chunkArray(emails, BATCH_SIZE);
      const allMessageIds: string[] = [];

      for (const chunk of chunks) {
        const batch = chunk.map((email) => {
          const unsubscribeUrl = this.unsubscribe.buildUnsubscribeUrl(
            companyId,
            email,
            campaignId,
          );

          return {
            from,
            replyTo,
            to: [email],
            subject: campaign.subject,
            headers: {
              'List-Unsubscribe': `<${unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
            html: fillUnsubscribe(html, unsubscribeUrl),
          };
        });

        const result = await (this.resend.client.batch as any).send(batch);

        // Resend v6 returns { data: { data: [...] } }
        const ids = Array.isArray(result?.data?.data)
          ? result.data.data
              .map((r: { id?: string }) => r.id)
              .filter((id): id is string => !!id)
          : [];

        allMessageIds.push(...ids);
      }

      // ── Write sent events ──────────────────────────────────
      // Always insert even if IDs are missing
      if (emails.length > 0) {
        const eventRows = emails.map((email, i) => ({
          companyId,
          campaignId,
          recipientEmail: email,
          resendMessageId: allMessageIds[i] ?? null,
          eventType: 'sent' as const,
        }));

        const EVENT_CHUNK = 500;
        for (const chunk of chunkArray(eventRows, EVENT_CHUNK)) {
          await this.db.insert(campaignEvents).values(chunk).execute();
        }
      }

      // ── Mark sent ──────────────────────────────────────────
      await this.campaignService.markSent(
        companyId,
        campaignId,
        count,
        allMessageIds[0] ?? undefined,
      );

      return { success: true, sentCount: count };
    } catch (err) {
      this.logger.error(
        `Campaign ${campaignId} send failed — refunding ${creditCost} credits`,
        err,
      );

      await this.credits.refund(
        companyId,
        creditCost,
        'email',
        'campaign',
        campaignId,
        `Send failed: ${(err as Error).message}`,
      );

      await this.campaignService.markFailed(companyId, campaignId);

      throw new BadRequestException(
        `Campaign send failed: ${(err as Error).message}`,
      );
    }
  }

  // -----------------------
  // SCHEDULED SENDS
  // Every minute, sends the campaigns whose time has come. The claim in
  // sendNow stops a campaign going out twice; the flag stops a long send
  // from overlapping the next tick on this instance.
  // -----------------------
  private scheduledRunActive = false;

  @Cron(CronExpression.EVERY_MINUTE, { name: 'campaign-scheduled-sends' })
  @TrackJob('campaign-sends')
  async runScheduledSends() {
    if (this.scheduledRunActive) return;
    this.scheduledRunActive = true;
    try {
      await this.processDueScheduled();
    } catch (err) {
      this.logger.error('Scheduled campaign run failed', err);
    } finally {
      this.scheduledRunActive = false;
    }
  }

  async processDueScheduled(now = new Date()) {
    const due = await this.campaignService.listDueScheduled(now);
    if (due.length === 0) return;

    this.logger.log(`Processing ${due.length} scheduled campaign(s)`);

    for (const campaign of due) {
      try {
        await this.sendNow(campaign.companyId, campaign.id);
      } catch (err) {
        // A campaign that could not start (no recipients, not enough
        // credits) would otherwise be retried every minute and go out
        // whenever the cause cleared. Back to draft instead, so the
        // merchant can fix it and send or schedule again. One that failed
        // mid-send is already marked failed by sendNow.
        this.logger.error(`Scheduled campaign ${campaign.id} failed`, err);
        await this.campaignService.returnScheduledToDraft(
          campaign.companyId,
          campaign.id,
          // Ours are written to be read; anything else may be a database
          // error, and the merchant sees this.
          err instanceof HttpException
            ? err.message
            : 'something went wrong on our side',
        );
      }
    }
  }
}

// ── Helpers ──────────────────────────────────────────────────
/** Every unsubscribe link in the email, for one recipient. */
function fillUnsubscribe(html: string, url: string): string {
  return html.split('{{unsubscribeUrl}}').join(url);
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}
