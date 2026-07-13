// src/domains/notification/services/onboarding-drip.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ResendProvider } from '../resend.provider';
import {
  onboardingWelcomeHtml,
  onboardingGettingStartedHtml,
  onboardingTipsSupportHtml,
} from '../templates/onboarding.html';

const FROM = 'Tyler from MyCenta <hello@salescenta.com>';

// CLIENT_DASHBOARD_URL is the admin origin only (no path)
const DASHBOARD_URL = `${process.env.CLIENT_DASHBOARD_URL ?? 'https://app.salescenta.com'}/setup`;

const DAY_MS = 24 * 60 * 60 * 1000;

export type OnboardingDripPayload = {
  email: string;
  firstName: string;
  step: 'welcome' | 'getting-started' | 'tips-support';
};

/**
 * Merchant onboarding drip: founder welcome immediately, getting-started
 * the next day, tips & support on day three. Scheduled as delayed BullMQ
 * jobs at signup so registration never waits on email.
 */
@Injectable()
export class OnboardingDripService {
  private readonly logger = new Logger(OnboardingDripService.name);

  constructor(
    @InjectQueue('emailQueue') private readonly emailQueue: Queue,
    private readonly resend: ResendProvider,
  ) {}

  async scheduleForNewMerchant(input: { email: string; firstName: string }) {
    const base = { email: input.email, firstName: input.firstName };

    const steps: { step: OnboardingDripPayload['step']; delay: number }[] = [
      { step: 'welcome', delay: 0 },
      { step: 'getting-started', delay: 1 * DAY_MS },
      { step: 'tips-support', delay: 3 * DAY_MS },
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

    this.logger.log(`[OnboardingDrip] Scheduled 3 steps for ${input.email}`);
  }

  async sendStep(payload: OnboardingDripPayload) {
    const d = { firstName: payload.firstName, dashboardUrl: DASHBOARD_URL };

    const content = {
      welcome: {
        subject: `Welcome to MyCenta, ${payload.firstName}!`,
        html: onboardingWelcomeHtml(d),
      },
      'getting-started': {
        subject: 'Five quick wins for your first week on MyCenta',
        html: onboardingGettingStartedHtml(d),
      },
      'tips-support': {
        subject: 'Selling more with MyCenta (and where to get help)',
        html: onboardingTipsSupportHtml(d),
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
