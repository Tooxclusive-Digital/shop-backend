// src/domains/campaigns/services/campaign-unsubscribe.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { and, asc, eq, gte, lte, ne } from 'drizzle-orm';
import { sameEmail } from '../email-match';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  campaignEvents,
  customers,
  subscribers,
} from 'src/infrastructure/drizzle/schema';
import { CampaignService } from './campaigns.service';

type UnsubscribeTokenPayload = {
  companyId: string;
  email: string;
  /** Missing from links sent before campaigns were put in the token. */
  campaignId?: string;
  /** When the link was made, in seconds. Added by the JWT library. */
  iat?: number;
};

/** How long after its links are made a campaign's sent rows can be saved. */
const SEND_WINDOW_MS = 60 * 60 * 1000;

@Injectable()
export class CampaignUnsubscribeService {
  private readonly logger = new Logger(CampaignUnsubscribeService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly campaignService: CampaignService,
  ) {}

  generateToken(companyId: string, email: string, campaignId: string): string {
    const payload: UnsubscribeTokenPayload = {
      companyId,
      email: email.toLowerCase().trim(),
      campaignId,
    };

    return this.jwtService.sign(payload, { expiresIn: '2y' });
  }

  buildUnsubscribeUrl(
    companyId: string,
    email: string,
    campaignId: string,
  ): string {
    const apiUrl = this.configService.get<string>('API_URL');
    const token = this.generateToken(companyId, email, campaignId);

    return `${apiUrl}/api/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  private verifyToken(token: string): UnsubscribeTokenPayload {
    try {
      return this.jwtService.verify<UnsubscribeTokenPayload>(token);
    } catch {
      throw new BadRequestException('Invalid or expired unsubscribe link.');
    }
  }

  async unsubscribeByToken(token: string) {
    const payload = this.verifyToken(token);
    const { companyId, email } = payload;

    if (await this.optOut(companyId, email)) {
      // The person is already off the list, so a failed count must not
      // tell them the link didn't work.
      try {
        await this.countForCampaign(payload);
      } catch (err) {
        this.logger.error('Could not count an unsubscribe', err);
      }
    }

    return { email };
  }

  /**
   * Takes the address off marketing. True only when it was still on, so
   * a second click, or a mail app that uses the link as well as the
   * reader, isn't counted again.
   *
   * One transaction, so of two requests at once the second waits for the
   * first and then finds nothing left to change.
   */
  private async optOut(companyId: string, email: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const changedSubscribers = await tx
        .update(subscribers)
        .set({ status: 'unsubscribed', updatedAt: new Date() })
        .where(
          and(
            eq(subscribers.companyId, companyId),
            sameEmail(subscribers.email, email),
            ne(subscribers.status, 'unsubscribed'),
          ),
        )
        .returning({ id: subscribers.id })
        .execute();

      const changedCustomers = await tx
        .update(customers)
        .set({ marketingOptIn: false, updatedAt: new Date() })
        .where(
          and(
            eq(customers.companyId, companyId),
            sameEmail(customers.billingEmail, email),
            eq(customers.marketingOptIn, true),
          ),
        )
        .returning({ id: customers.id })
        .execute();

      return changedSubscribers.length + changedCustomers.length > 0;
    });
  }

  /** Adds the unsubscribe to the campaign whose email it came from. */
  private async countForCampaign(payload: UnsubscribeTokenPayload) {
    const { companyId, email } = payload;
    const campaignId =
      payload.campaignId ?? (await this.campaignFromLinkDate(payload));

    if (!campaignId) {
      this.logger.warn('Unsubscribe link matches no campaign, so not counted');
      return;
    }

    await this.db
      .insert(campaignEvents)
      .values({
        companyId,
        campaignId,
        recipientEmail: email,
        eventType: 'unsubscribed',
      })
      .execute();

    await this.campaignService.incrementStat(campaignId, 'unsubscribeCount');
  }

  /**
   * Links last two years, and those sent before the campaign was put in
   * the token only say when they were made. The send step makes the link,
   * then saves the sent row, so the campaign is the first one sent to this
   * address from that moment on.
   */
  private async campaignFromLinkDate({
    companyId,
    email,
    iat,
  }: UnsubscribeTokenPayload): Promise<string | null> {
    if (!iat) return null;

    const madeAt = new Date(iat * 1000);
    const [sent] = await this.db
      .select({ campaignId: campaignEvents.campaignId })
      .from(campaignEvents)
      .where(
        and(
          eq(campaignEvents.companyId, companyId),
          eq(campaignEvents.eventType, 'sent'),
          sameEmail(campaignEvents.recipientEmail, email),
          gte(campaignEvents.createdAt, madeAt),
          lte(
            campaignEvents.createdAt,
            new Date(madeAt.getTime() + SEND_WINDOW_MS),
          ),
        ),
      )
      .orderBy(asc(campaignEvents.createdAt))
      .limit(1)
      .execute();

    return sent?.campaignId ?? null;
  }
}
