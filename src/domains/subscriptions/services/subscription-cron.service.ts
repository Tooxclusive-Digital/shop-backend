// src/domains/subscriptions/services/subscription-cron.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { SubscriptionInvoicingService } from '../invoices/subscription-invoicing.service';
import { Cron } from '@nestjs/schedule';
import { Inject } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companySubscriptions,
  subscriptionPlans,
  users,
  companies,
  companyRoles,
  stores,
  storeDomains,
} from 'src/infrastructure/drizzle/schema';
import { and, eq, inArray, lte, gte, ne, sql, isNull, desc } from 'drizzle-orm';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { SubscriptionNotificationService } from 'src/domains/notification/email/services/subscription-notification.service';
import { areTrialEmailsMuted } from 'src/domains/notification/email/trial-emails';
import { format } from 'date-fns';
import { priceForCycle, BILLING_CYCLES } from '../billing-cycle';
import { PaystackAutoRenewService } from './paystack-auto-renew.service';

@Injectable()
export class SubscriptionCronService {
  private readonly logger = new Logger(SubscriptionCronService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly notifications: SubscriptionNotificationService,
    private readonly invoicing: SubscriptionInvoicingService,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {}

  // ── Run daily at midnight ─────────────────────────────────
  @Cron('0 9 * * *')
  async processExpiredSubscriptions() {
    const now = new Date();
    this.logger.log('[SubscriptionCron] Checking expired subscriptions...');

    // Paystack auto-renewal first. Renewals a webhook missed are recorded
    // before anything below can mark a paid company past due (the three
    // 9am jobs run in no fixed order, which is why this isn't its own
    // @Cron). Then any company we've stopped billing that Paystack may
    // still charge is retried.
    try {
      await this.autoRenew.reconcileDue(now);
      await this.autoRenew.stopCutOffSubscriptions();
    } catch (err: any) {
      this.logger.error(
        `[SubscriptionCron][ALERT] Paystack auto-renew sweep failed: ${err?.message}`,
      );
    }

    // ── Day 0: period just ended — send invoice, keep active ──
    // Compare dates (not timestamps) so a midnight period_end isn't missed
    // when the cron runs at 9am (which would be outside a 24h lookback window).
    const justExpired = await this.db
      .select({
        companyId: companySubscriptions.companyId,
        billingCycle: companySubscriptions.billingCycle,
        planName: subscriptionPlans.name,
        monthlyPriceNGN: subscriptionPlans.monthlyPriceNGN,
        quarterlyPriceNGN: subscriptionPlans.quarterlyPriceNGN,
        semiannualPriceNGN: subscriptionPlans.semiannualPriceNGN,
        annualPriceNGN: subscriptionPlans.annualPriceNGN,
      })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(
        and(
          eq(companySubscriptions.status, 'active'),
          sql`${companySubscriptions.currentPeriodEnd}::date = (now() - interval '1 day')::date`,
          // Auto-renewing: Paystack charges the card, so there's nothing to
          // ask them to pay. A failed charge makes the row past due.
          isNull(companySubscriptions.paystackSubscriptionCode),
        ),
      )
      .execute();

    for (const row of justExpired) {
      try {
        const recipients = await this.getBillingRecipients(row.companyId);
        if (!recipients.length) continue;

        const amountNGN = priceForCycle(row, row.billingCycle);

        // Cycle-aware label: a single "Month Year" is only accurate for
        // the monthly cycle — a quarterly/semiannual/annual invoice
        // covers more than one calendar month.
        const period =
          row.billingCycle === 'monthly'
            ? format(now, 'MMMM yyyy')
            : `${BILLING_CYCLES[row.billingCycle].label} — ${format(now, 'MMMM yyyy')}`;

        for (const recipient of recipients) {
          await this.notifications.sendSubscriptionInvoice({
            email: recipient.email,
            ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
            companyName: recipient.companyName,
            planName: row.planName,
            amountNGN,
            period,
            daysUntilExpiry: 10,
          });
        }

        this.logger.log(
          `[SubscriptionCron] Invoice sent to ${recipients.length} recipient(s): ${row.companyId}`,
        );
      } catch (err: any) {
        this.logger.error(
          `[SubscriptionCron] Failed to send invoice for ${row.companyId}: ${err?.message}`,
        );
      }
    }

    // ── Day 3: flip active → past_due (3-day grace period) ───
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);

    const overdueActive = await this.db
      .select({ companyId: companySubscriptions.companyId })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(
        and(
          eq(companySubscriptions.status, 'active'),
          lte(companySubscriptions.currentPeriodEnd, threeDaysAgo),
        ),
      )
      .execute();

    for (const { companyId } of overdueActive) {
      await this.subscriptions.markPastDue(companyId);
      this.logger.log(`[SubscriptionCron] Active → past_due: ${companyId}`);
    }

    // ── Expire trials ─────────────────────────────────────────
    const expiredTrials = await this.db
      .select({ companyId: companySubscriptions.companyId })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(
        and(
          eq(companySubscriptions.status, 'trialing'),
          lte(companySubscriptions.trialEndsAt, now),
          ne(subscriptionPlans.name, 'Custom'),
        ),
      )
      .execute();

    for (const { companyId } of expiredTrials) {
      await this.subscriptions.markExpired(companyId);
      this.logger.log(`[SubscriptionCron] Trial expired: ${companyId}`);

      // The 3-day reminder is otherwise the last thing a lapsing trial
      // hears — without this they discover the lockout by walking into
      // it. Failures here must not stop the expiry loop.
      try {
        if (await areTrialEmailsMuted(this.db, companyId)) continue;
        const recipients = await this.getBillingRecipients(companyId, [
          'owner',
        ]);
        const storeUrl = await this.getPrimaryStoreUrl(companyId);

        for (const recipient of recipients) {
          await this.notifications.sendTrialEnded({
            email: recipient.email,
            ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
            companyName: recipient.companyName,
            storeUrl,
          });
        }
      } catch (err: any) {
        this.logger.error(
          `[SubscriptionCron] Failed to send trial-ended email for ${companyId}: ${err?.message}`,
        );
      }
    }

    // ── Expire past_due after 9 days (incl. Custom/Enterprise) ─
    const nineDaysAgo = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000);

    const expiredPastDue = await this.db
      .select({ companyId: companySubscriptions.companyId })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(
        and(
          eq(companySubscriptions.status, 'past_due'),
          lte(companySubscriptions.currentPeriodEnd, nineDaysAgo),
        ),
      )
      .execute();

    for (const { companyId } of expiredPastDue) {
      // Stop Paystack first: an expired plan must never be charged.
      await this.autoRenew.disableForCompany(companyId, 'expired');
      await this.subscriptions.markExpired(companyId);
      this.logger.log(`[SubscriptionCron] Past due expired: ${companyId}`);
    }

    this.logger.log(
      `[SubscriptionCron] Done — ${overdueActive.length} active→past_due, ${expiredTrials.length} trials expired, ${expiredPastDue.length} past_due expired`,
    );
  }

  /**
   * Issues invoices for periods about to begin.
   *
   * Runs alongside the reminders because it answers the same question at
   * the same moment — a merchant told their renewal is coming needs the
   * invoice for it, not just the date.
   */
  @Cron('0 9 * * *')
  async issueUpcomingInvoices() {
    const issued = await this.invoicing.issueUpcoming();
    if (issued) {
      this.logger.log(`[SubscriptionCron] Issued ${issued} invoice(s)`);
    }
  }

  // ── Run daily at 9am WAT (8am UTC) ───────────────────────
  @Cron('0 9 * * *')
  async sendSubscriptionReminders() {
    const now = new Date();
    this.logger.log('[SubscriptionCron] Sending subscription reminders...');

    let trialRemindersSent = 0;
    let pastDueRemindersSent = 0;

    // ── Trial reminder: 3 days left ──────────────────────────
    // One reminder, then the trial-ended notice. There used to be three
    // (7, 3 and 1 days), and with the onboarding emails a merchant on a
    // 14-day trial heard from us eight times; 7 days left arrived halfway
    // through, before they'd had a chance to try anything.
    // Custom plan excluded — they don't have trials
    const reminderDays = [3];

    for (const days of reminderDays) {
      const windowStart = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      windowStart.setHours(0, 0, 0, 0);

      const windowEnd = new Date(windowStart);
      windowEnd.setHours(23, 59, 59, 999);

      const trialRows = await this.db
        .select({
          companyId: companySubscriptions.companyId,
          trialEndsAt: companySubscriptions.trialEndsAt,
          planName: subscriptionPlans.name,
        })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(
          and(
            eq(companySubscriptions.status, 'trialing'),
            gte(companySubscriptions.trialEndsAt, windowStart),
            lte(companySubscriptions.trialEndsAt, windowEnd),
            ne(subscriptionPlans.name, 'Custom'), // ← Custom can't be trialing anyway
          ),
        )
        .execute();

      for (const row of trialRows) {
        if (await areTrialEmailsMuted(this.db, row.companyId)) continue;
        // The owner only: an accountant starts getting billing emails
        // once there's a real invoice, not while the business is trying
        // SalesCenta out.
        const recipients = await this.getBillingRecipients(row.companyId, [
          'owner',
        ]);
        if (!recipients.length) continue;

        for (const recipient of recipients) {
          await this.notifications.sendTrialEnding({
            email: recipient.email,
            ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
            companyName: recipient.companyName,
            daysLeft: days,
            trialEndsAt: new Date(row.trialEndsAt!),
          });
        }

        trialRemindersSent += recipients.length;
        this.logger.log(
          `[SubscriptionCron] Trial reminder sent to ${recipients.length} recipient(s) — ${days} days left`,
        );
      }
    }

    // ── Past due reminders every 3 days + urgent final days ───
    // Custom plan INCLUDED — they should still get payment reminders
    const pastDueReminderDays = [3, 5, 7, 9];

    for (const daysSince of pastDueReminderDays) {
      const windowStart = new Date(
        now.getTime() - daysSince * 24 * 60 * 60 * 1000,
      );
      windowStart.setHours(0, 0, 0, 0);

      const windowEnd = new Date(windowStart);
      windowEnd.setHours(23, 59, 59, 999);

      const pastDueRows = await this.db
        .select({
          companyId: companySubscriptions.companyId,
          currentPeriodEnd: companySubscriptions.currentPeriodEnd,
          planName: subscriptionPlans.name,
        })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(
          and(
            eq(companySubscriptions.status, 'past_due'),
            gte(companySubscriptions.currentPeriodEnd, windowStart),
            lte(companySubscriptions.currentPeriodEnd, windowEnd),
            // ← no Custom exclusion here — everyone gets payment reminders
          ),
        )
        .execute();

      for (const row of pastDueRows) {
        const recipients = await this.getBillingRecipients(row.companyId);
        if (!recipients.length) continue;

        const daysUntilExpiry = 10 - daysSince;

        for (const recipient of recipients) {
          await this.notifications.sendPastDue({
            email: recipient.email,
            ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
            companyName: recipient.companyName,
            planName: row.planName,
            daysUntilExpiry,
          });
        }

        pastDueRemindersSent += recipients.length;
        this.logger.log(
          `[SubscriptionCron] Past due reminder sent to ${recipients.length} recipient(s) — ${daysUntilExpiry} days until expiry`,
        );
      }
    }

    this.logger.log(
      `[SubscriptionCron] Reminders sent — ${trialRemindersSent} trial + ${pastDueRemindersSent} past_due`,
    );
  }

  // ── Get all owners for a company ─────────────────────────
  /**
   * Primary storefront URL for a company, or null when no domain is
   * configured. Queried directly rather than via StoresService.
   * getPrimaryStoreUrl, which needs a storeId the cron doesn't carry.
   */
  private async getPrimaryStoreUrl(companyId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ domain: storeDomains.domain })
      .from(storeDomains)
      .innerJoin(stores, eq(storeDomains.storeId, stores.id))
      .where(
        and(
          eq(stores.companyId, companyId),
          eq(stores.isActive, true),
          isNull(stores.deletedAt),
          isNull(storeDomains.deletedAt),
        ),
      )
      .orderBy(desc(storeDomains.isPrimary))
      .limit(1)
      .execute();

    if (!row?.domain) return null;

    return /^https?:\/\//i.test(row.domain)
      ? row.domain
      : `https://${row.domain}`;
  }

  /**
   * Owners and accountants (or just the given roles) who haven't turned
   * billing emails off, always keeping at least one owner.
   */
  private async getBillingRecipients(
    companyId: string,
    roles: string[] = ['owner', 'accountant'],
  ) {
    const rows = await this.db
      .select({
        userId: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        companyName: companies.name,
        isOwner: sql<boolean>`${companyRoles.name} = 'owner'`,
      })
      .from(users)
      .innerJoin(companies, eq(users.companyId, companies.id))
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.isActive, true),
          // Owner is too busy in a lot of these companies to see billing
          // reminders in time — accountant (if the company has one) gets
          // them too so payment lapses actually get caught.
          inArray(companyRoles.name, roles),
        ),
      )
      .execute();

    return this.notificationPrefs.filterEmailRecipients(rows, 'billing');
  }
}
