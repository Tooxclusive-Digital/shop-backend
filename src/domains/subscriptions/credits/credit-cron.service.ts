// src/domains/subscriptions/credits/credit-cron.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companyRoles,
  companySubscriptions,
  creditBalance,
  subscriptionPlans,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CreditNotificationService } from 'src/domains/notification/email/services/credit-notification.service';

// Warn when balance falls to 20% of the plan's monthly credit allowance,
// but never lower than this floor (plans with tiny/zero allowances)
const MIN_WARN_THRESHOLD = 10;
// Don't re-email the same company more often than this
const COOLDOWN_DAYS = 7;

@Injectable()
export class CreditCronService {
  private readonly logger = new Logger(CreditCronService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly notifications: CreditNotificationService,
    private readonly notificationPrefs: NotificationPreferencesService,
  ) {}

  // ── Daily at 9am, same slot as the subscription reminders ──
  @Cron('0 9 * * *')
  @TrackJob('low-credits')
  async notifyLowCreditCompanies() {
    this.logger.log('[CreditCron] Checking for low credit balances...');

    const cooldownCutoff = new Date(
      Date.now() - COOLDOWN_DAYS * 24 * 60 * 60 * 1000,
    );

    const lowBalances = await this.db
      .select({
        companyId: creditBalance.companyId,
        balance: creditBalance.balance,
        monthlyCredits: subscriptionPlans.monthlyCredits,
      })
      .from(creditBalance)
      .innerJoin(
        companySubscriptions,
        eq(companySubscriptions.companyId, creditBalance.companyId),
      )
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(
        and(
          // only companies that actually use credits
          gt(creditBalance.lifetimeCredits, 0),
          // below 20% of plan allowance (or the floor, whichever is higher)
          lte(
            creditBalance.balance,
            sql`GREATEST(${MIN_WARN_THRESHOLD}, ${subscriptionPlans.monthlyCredits} / 5)`,
          ),
          // cooldown
          or(
            isNull(creditBalance.lowCreditNotifiedAt),
            lt(creditBalance.lowCreditNotifiedAt, cooldownCutoff),
          ),
        ),
      )
      .execute();

    if (!lowBalances.length) {
      this.logger.log('[CreditCron] No companies below threshold.');
      return;
    }

    for (const row of lowBalances) {
      try {
        const recipients = await this.getBillingRecipients(row.companyId);

        for (const recipient of recipients) {
          await this.notifications.sendLowCreditWarning({
            email: recipient.email,
            ownerName:
              `${recipient.firstName} ${recipient.lastName}`.trim() || 'there',
            companyName: recipient.companyName,
            balance: row.balance,
          });
        }

        if (recipients.length) {
          await this.db
            .update(creditBalance)
            .set({ lowCreditNotifiedAt: new Date() })
            .where(eq(creditBalance.companyId, row.companyId))
            .execute();
        }
      } catch (error) {
        this.logger.error(
          `[CreditCron] Failed to notify company ${row.companyId}`,
          error,
        );
      }
    }

    this.logger.log(
      `[CreditCron] Processed ${lowBalances.length} low-balance compan${lowBalances.length === 1 ? 'y' : 'ies'}.`,
    );
  }

  // Same recipients as billing reminders: owners plus accountants who
  // haven't turned billing emails off, always keeping one owner
  private async getBillingRecipients(companyId: string) {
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
          inArray(companyRoles.name, ['owner', 'accountant']),
        ),
      )
      .execute();

    return this.notificationPrefs.filterEmailRecipients(rows, 'billing');
  }
}
