import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  automationActions,
  companies,
  companyRolePermissions,
  companyRoles,
  permissions,
  users,
  userStoreAccess,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { WeeklySummaryEmailService } from 'src/domains/notification/email/services/weekly-summary.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { lagosToday } from 'src/domains/pipeline/follow-up-rules';
import { isReviewEmailHour } from 'src/domains/reviews/review-email-hours';
import { money } from './automation-messages';
import {
  AutomationQueueService,
  goesByItself,
  waitsForPerson,
} from './automation-queue.service';
import {
  RULES,
  resolveSetting,
  type RuleKey,
  type RuleSetting,
} from './automation-rules';
import { AutomationSenderService } from './automation-sender.service';
import { AutomationSettingsService } from './automation-settings.service';

/** The ones that email customers when they're set to do it themselves. */
const EMAILS: readonly RuleKey[] = ['reply', 'quote', 'invoice', 'after'];
/** What a store's people have waiting, for the weekly summary. */
const PEOPLE_RULES: readonly RuleKey[] = ['reply', 'quote', 'after', 'quiet'];
/** Per store and automation, each hour. */
const SWEEP_LIMIT = 100;
/** Lagos hour the weekly summary goes, and quiet deals close. */
const MORNING_HOUR = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

type StoreOn = {
  companyId: string;
  storeId: string;
  mode: string;
  config: Record<string, unknown>;
  updatedByUserId: string | null;
};

const lagosHour = (at: Date) =>
  new Date(at.getTime() + 3_600_000).getUTCHours();

export function isSummaryDay(day: unknown, now: Date): boolean {
  const weekday = new Date(now.getTime() + 3_600_000).getUTCDay();
  return weekday === (day === 'friday' ? 5 : 1);
}

/**
 * Every hour, what the automations do by themselves. Emails go in the
 * same hours review requests do (10 to 12 and 1 to 3, the company's
 * time), so a customer never hears from a shop at night.
 */
@Injectable()
export class AutomationSweepService {
  private readonly logger = new Logger(AutomationSweepService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly config: ConfigService,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
    private readonly settings: AutomationSettingsService,
    private readonly queue: AutomationQueueService,
    private readonly sender: AutomationSenderService,
    private readonly moves: DealMovesService,
    private readonly weekly: WeeklySummaryEmailService,
  ) {}

  // Away from the cart reminders (on the half hours) and the review
  // requests (a quarter past).
  @Cron('40 * * * *')
  async run(): Promise<void> {
    await this.sweep(new Date());
  }

  async sweep(now: Date): Promise<void> {
    await this.safely('releasing stuck sends', () =>
      this.sender.releaseStuck(now),
    );
    // One at a time: a company out of credits is out for all of them.
    const broke = new Set<string>();
    for (const rule of EMAILS) {
      for (const store of await this.storesOn(rule)) {
        if (broke.has(store.companyId)) continue;
        await this.safely(`${rule} for store ${store.storeId}`, async () => {
          if (!(await this.sendDue(rule, store, now))) {
            broke.add(store.companyId);
          }
        });
      }
    }
    if (lagosHour(now) === MORNING_HOUR) {
      for (const store of await this.storesOn('quiet')) {
        await this.safely(`quiet deals for store ${store.storeId}`, () =>
          this.closeQuiet(store, now),
        );
      }
      for (const store of await this.storesOn('weekly')) {
        await this.safely(`weekly summary for store ${store.storeId}`, () =>
          this.sendWeekly(store, now),
        );
      }
    }
  }

  private async storesOn(rule: RuleKey): Promise<StoreOn[]> {
    try {
      return (await this.settings.storesOn(rule)) as StoreOn[];
    } catch (err: any) {
      this.logger.error(`[Automations] ${rule}: ${err?.message}`, err?.stack);
      return [];
    }
  }

  /** Whether the plugin the automation works on is still on. */
  private async isOn(rule: RuleKey, companyId: string) {
    if (RULES[rule].crm) {
      return this.companySettings.isPluginEnabled(companyId, 'follow_ups');
    }
    return rule === 'invoice'
      ? this.companySettings.isPluginEnabled(companyId, 'invoicing')
      : true;
  }

  /** False when the company has run out of email credits. */
  private async sendDue(
    rule: RuleKey,
    on: StoreOn,
    now: Date,
  ): Promise<boolean> {
    const [company] = await this.db
      .select({ timezone: companies.timezone })
      .from(companies)
      .where(eq(companies.id, on.companyId))
      .limit(1)
      .execute();
    if (!company || !isReviewEmailHour(company.timezone, now)) return true;
    if (!(await this.isOn(rule, on.companyId))) return true;

    const setting = resolveSetting(rule, on);
    const due = (
      await this.queue.list(on.storeId, rule, setting, undefined, now)
    )
      .filter((i) => goesByItself(i, setting, now))
      .slice(0, SWEEP_LIMIT);
    if (!due.length) return true;

    const store = await this.sender.store(on.companyId, on.storeId);
    // Someone with two late invoices or two quotes hears about one a day,
    // whichever is worth most.
    const written = await this.writtenToday(on.storeId, now);
    let sent = 0;
    let credits = true;
    for (const item of due) {
      const to = item.email!.toLowerCase();
      if (written.has(to)) continue;
      const res = await this.sender.sendEmail(
        item,
        store,
        this.sender.compose(item, setting, 'email', store, null, now),
        null,
        on.updatedByUserId,
      );
      if (res === 'no_credits') {
        credits = false;
        break;
      }
      written.add(to);
      if (res === 'sent') sent++;
    }
    if (sent) await this.cache.bumpCompanyVersion(on.companyId);
    return credits;
  }

  /** Who the automations have emailed in this store since midnight. */
  private async writtenToday(storeId: string, now: Date): Promise<Set<string>> {
    const rows = await this.db
      .select({ to: sql<string | null>`${automationActions.data}->>'to'` })
      .from(automationActions)
      .where(
        and(
          eq(automationActions.storeId, storeId),
          eq(automationActions.channel, 'email'),
          inArray(automationActions.status, ['done', 'sending']),
          sql`(${automationActions.createdAt} AT TIME ZONE 'Africa/Lagos')::date = ${lagosToday(now)}::date`,
        ),
      )
      .execute();
    return new Set(rows.map((r) => r.to).filter((to): to is string => !!to));
  }

  private async closeQuiet(on: StoreOn, now: Date) {
    if (!(await this.isOn('quiet', on.companyId))) return;
    const setting = resolveSetting('quiet', on);
    const due = (
      await this.queue.list(on.storeId, 'quiet', setting, undefined, now)
    ).slice(0, SWEEP_LIMIT);
    let closed = 0;
    for (const item of due) {
      if (!goesByItself(item, setting, now)) continue;
      if (
        await this.moves.closeQuiet(item.subjectId, Number(setting.config.wait))
      ) {
        await this.sender.claim(item, on, { status: 'done', userId: null });
        closed++;
      }
    }
    if (closed) await this.cache.bumpCompanyVersion(on.companyId);
  }

  // ── The weekly summary ────────────────────────────────────────────────────

  private async sendWeekly(on: StoreOn, now: Date) {
    const setting = resolveSetting('weekly', on);
    if (!isSummaryDay(setting.config.day, now)) return;
    if (!(await this.isOn('weekly', on.companyId))) return;
    const to = await this.readers(on, setting);
    if (!to.length) return;

    // Taken first: one a week, whoever runs this.
    const id = await this.sender.claim(
      {
        rule: 'weekly',
        subjectId: on.storeId,
        step: 'weekly',
        dedupeKey: `weekly:${on.storeId}:${lagosToday(now)}`,
        dealId: null,
        name: 'Weekly summary',
      } as any,
      on,
      { status: 'done', userId: null, data: { count: to.length } },
    );
    if (!id) return;

    const [store, won, all] = await Promise.all([
      this.sender.store(on.companyId, on.storeId),
      this.wonThisWeek(on.storeId, now),
      this.settings.all(on.storeId),
    ]);
    const waiting = new Map<string, number>();
    // The ones it has already closed this week count too.
    let quiet = await this.closedThisWeek(on.storeId, now);
    for (const rule of PEOPLE_RULES) {
      const items = (
        await this.queue.list(
          on.storeId,
          rule,
          // What went quiet is worth knowing even where nobody's asked
          // about it one by one.
          rule === 'quiet' && all.quiet.mode === 'off'
            ? { ...all.quiet, mode: 'ask' }
            : all[rule],
          undefined,
          now,
        )
      ).filter((i) => rule === 'quiet' || waitsForPerson(i, all[rule]));
      if (rule === 'quiet') {
        quiet += items.length;
        if (all.quiet.mode === 'off') continue;
      }
      for (const i of items) {
        const who = i.ownerName ?? 'Nobody yet';
        waiting.set(who, (waiting.get(who) ?? 0) + 1);
      }
    }
    const base = (this.config.get<string>('CLIENT_URL') ?? '').replace(
      /\/+$/,
      '',
    );
    for (const person of to) {
      await this.safely('weekly summary email', () =>
        this.weekly.send(person.email, {
          storeName: store.name,
          firstName: person.firstName,
          won,
          quiet,
          waiting: [...waiting]
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count),
          automationsUrl: `${base}/automations`,
        }),
      );
    }
  }

  private async closedThisWeek(storeId: string, now: Date) {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(automationActions)
      .where(
        and(
          eq(automationActions.storeId, storeId),
          eq(automationActions.rule, 'quiet'),
          eq(automationActions.status, 'done'),
          gte(
            automationActions.createdAt,
            new Date(now.getTime() - 7 * DAY_MS),
          ),
        ),
      )
      .execute();
    return Number(row?.count ?? 0);
  }

  private async wonThisWeek(storeId: string, now: Date) {
    const from = new Date(now.getTime() - 7 * DAY_MS).toISOString();
    const res = await this.db.execute(sql`
      SELECT count(*)::int AS count, coalesce(sum(value_minor), 0) AS value,
        max(currency) AS currency
      FROM deals
      WHERE store_id = ${storeId} AND archived_at IS NULL
        AND won_at >= ${from}::timestamptz`);
    const [row] = (Array.isArray(res) ? res : (res as any).rows) as {
      count: number;
      value: string;
      currency: string | null;
    }[];
    return {
      count: Number(row?.count ?? 0),
      value: money(Number(row?.value ?? 0), row?.currency ?? 'NGN'),
    };
  }

  /** Owners, or everyone who sees every deal, who works in the store. */
  private async readers(on: StoreOn, setting: RuleSetting) {
    const owners = setting.config.to === 'owners';
    return this.db
      .selectDistinct({ email: users.email, firstName: users.firstName })
      .from(users)
      .innerJoin(companyRoles, eq(companyRoles.id, users.companyRoleId))
      .innerJoin(
        companyRolePermissions,
        eq(companyRolePermissions.companyRoleId, users.companyRoleId),
      )
      .innerJoin(
        permissions,
        and(
          eq(permissions.id, companyRolePermissions.permissionId),
          eq(permissions.key, 'deals.read_all'),
        ),
      )
      .innerJoin(
        userStoreAccess,
        and(
          eq(userStoreAccess.userId, users.id),
          eq(userStoreAccess.storeId, on.storeId),
          eq(userStoreAccess.isActive, true),
        ),
      )
      .where(
        and(
          eq(users.companyId, on.companyId),
          eq(users.isActive, true),
          owners ? eq(companyRoles.name, 'owner') : undefined,
        ),
      )
      .execute();
  }

  private async safely(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(
        `[Automations] ${what} failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
