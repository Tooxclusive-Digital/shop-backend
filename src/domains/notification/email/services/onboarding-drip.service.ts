// src/domains/notification/email/services/onboarding-drip.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { products, users } from 'src/infrastructure/drizzle/schema';
import { ResendProvider } from '../resend.provider';
import {
  onboardingWelcomeHtml,
  onboardingGettingStartedHtml,
} from '../templates/onboarding.html';
import { OnboardingDripPayload } from '../../input/onboarding-drip.type';
import { areTrialEmailsMuted } from '../trial-emails';

const FROM = 'Tyler from SalesCenta <hello@salescenta.com>';

// CLIENT_DASHBOARD_URL is the admin origin only (no path)
const DASHBOARD_URL = `${process.env.CLIENT_DASHBOARD_URL ?? 'https://app.salescenta.com'}/setup`;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Merchant onboarding drip: the founder welcome at signup, and one
 * follow-up two days later for a merchant who hasn't added a product yet.
 * (It used to be three emails in three days, on top of verification; a
 * new merchant on a 14-day trial was getting too much from us.)
 * Scheduled as delayed BullMQ jobs at signup so registration never waits
 * on email.
 */
@Injectable()
export class OnboardingDripService {
  private readonly logger = new Logger(OnboardingDripService.name);

  constructor(
    @InjectQueue('emailQueue') private readonly emailQueue: Queue,
    private readonly resend: ResendProvider,
    @Inject(DRIZZLE) private readonly db: db,
  ) {}

  async scheduleForNewMerchant(input: { email: string; firstName: string }) {
    const base = { email: input.email, firstName: input.firstName };

    const steps: { step: OnboardingDripPayload['step']; delay: number }[] = [
      { step: 'welcome', delay: 0 },
      { step: 'getting-started', delay: 2 * DAY_MS },
    ];

    for (const { step, delay } of steps) {
      await this.emailQueue.add(
        'onboardingDrip',
        { ...base, step } satisfies OnboardingDripPayload,
        {
          delay,
          // one signup schedules each step exactly once
          jobId: `onboarding:${input.email}:${step}`,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }

    this.logger.log(
      `[OnboardingDrip] Scheduled ${steps.length} steps for ${input.email}`,
    );
  }

  /**
   * The follow-up is for a merchant who hasn't got going: one who has
   * added a product doesn't need it, and one SalesCenta is onboarding by
   * hand has their trial emails muted.
   */
  private async shouldSkipFollowUp(email: string): Promise<string | null> {
    const [user] = await this.db
      .select({ companyId: users.companyId })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
      .limit(1)
      .execute();
    if (!user?.companyId) return null;

    if (await areTrialEmailsMuted(this.db, user.companyId)) {
      return 'trial emails muted';
    }

    const [product] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.companyId, user.companyId), isNull(products.deletedAt)),
      )
      .limit(1)
      .execute();
    return product ? 'already has products' : null;
  }

  async sendStep(payload: OnboardingDripPayload) {
    // Merged into 'getting-started'; jobs queued before the change are
    // dropped rather than sent.
    if (payload.step === 'tips-support') return;

    if (payload.step === 'getting-started') {
      const reason = await this.shouldSkipFollowUp(payload.email);
      if (reason) {
        this.logger.log(
          `[OnboardingDrip] Skipped '${payload.step}' for ${payload.email}: ${reason}`,
        );
        return;
      }
    }

    const d = { firstName: payload.firstName, dashboardUrl: DASHBOARD_URL };

    const content = {
      welcome: {
        subject: `Welcome to SalesCenta, ${payload.firstName}!`,
        html: onboardingWelcomeHtml(d),
      },
      'getting-started': {
        subject: 'A few things worth setting up this week',
        html: onboardingGettingStartedHtml(d),
      },
    }[payload.step];

    if (!content) return;

    try {
      await this.resend.client.emails.send({
        to: payload.email,
        from: FROM,
        subject: content.subject,
        html: content.html,
      });
      this.logger.log(
        `[OnboardingDrip] Sent '${payload.step}' to ${payload.email}`,
      );
    } catch (error) {
      this.logger.error(
        `[OnboardingDrip] Failed '${payload.step}' to ${payload.email}`,
        error,
      );
    }
  }
}
