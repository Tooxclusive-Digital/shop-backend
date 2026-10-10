import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companySettings,
  companySubscriptions,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { TRIAL_EMAILS_MUTED_SETTING_KEY } from 'src/domains/notification/email/trial-emails';

export type PlatformMerchantRow = {
  companyId: string;
  companyName: string;
  ownerEmail: string | null;
  planName: string | null;
  status: string | null;
  trialEndsAt: Date | null;
  trialEmailsMuted: boolean;
};

/**
 * Merchants from the support app's side: find one, see where they are in
 * their trial, and mute the automated trial emails for a merchant being
 * onboarded by hand.
 */
@Injectable()
export class PlatformMerchantsService {
  private readonly logger = new Logger(PlatformMerchantsService.name);

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * By company name or any team member's email. With no search, the
   * merchants on trial now, ending soonest first: the ones this screen is
   * mostly for.
   */
  async search(query: string): Promise<PlatformMerchantRow[]> {
    const q = query.trim();
    const like = `%${q}%`;

    const rows = await this.db
      .select({
        companyId: companies.id,
        companyName: companies.name,
        ownerEmail: sql<string | null>`(
          select u.email from users u
          join company_roles r on r.id = u.company_role_id
          where u.company_id = ${companies.id} and r.name = 'owner' and u.is_active
          order by u.created_at asc limit 1
        )`,
        planName: subscriptionPlans.name,
        status: companySubscriptions.status,
        trialEndsAt: companySubscriptions.trialEndsAt,
        trialEmailsMuted: sql<boolean>`coalesce((
          select cs.value::text = 'true' from company_settings cs
          where cs.company_id = ${companies.id} and cs.key = ${TRIAL_EMAILS_MUTED_SETTING_KEY}
        ), false)`,
      })
      .from(companies)
      .leftJoin(
        companySubscriptions,
        eq(companySubscriptions.companyId, companies.id),
      )
      .leftJoin(
        subscriptionPlans,
        eq(subscriptionPlans.id, companySubscriptions.planId),
      )
      .where(
        and(
          isNull(companies.deletedAt),
          q.length >= 2
            ? sql`(${companies.name} ILIKE ${like} OR EXISTS (
                select 1 from users u
                where u.company_id = ${companies.id} and u.email ILIKE ${like}
              ))`
            : eq(companySubscriptions.status, 'trialing'),
        ),
      )
      .orderBy(
        q.length >= 2
          ? asc(companies.name)
          : asc(companySubscriptions.trialEndsAt),
      )
      .limit(25)
      .execute();

    return rows.map((r) => ({ ...r, trialEmailsMuted: !!r.trialEmailsMuted }));
  }

  async setTrialEmailsMuted(
    companyId: string,
    muted: boolean,
    changedBy: string,
  ) {
    const [company] = await this.db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .limit(1)
      .execute();
    if (!company) throw new NotFoundException('Merchant not found');

    await this.db
      .insert(companySettings)
      .values({ companyId, key: TRIAL_EMAILS_MUTED_SETTING_KEY, value: muted })
      .onConflictDoUpdate({
        target: [companySettings.companyId, companySettings.key],
        set: { value: sql`EXCLUDED.value` },
      })
      .execute();

    this.logger.log(
      `[PlatformMerchants] Trial emails ${muted ? 'muted' : 'unmuted'} for ${company.name} (${companyId}) by ${changedBy}`,
    );

    return { companyId, trialEmailsMuted: muted };
  }
}
