import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  SQL,
  sql,
} from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companyRolePermissions,
  customers,
  dealCollaborators,
  dealActivities,
  deals,
  notifications,
  permissions,
  pipelineStages,
  stores,
  userStoreAccess,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { FollowUpsDigestEmailService } from 'src/domains/notification/email/services/follow-ups-digest.service';
import {
  FollowUpsDigestRow,
  NeededSoonDeal,
} from 'src/domains/notification/email/templates/follow-ups-digest.html';
import { addDays } from './follow-up-rules';
import { followUpDays } from './follow-ups.service';

/** How close a needed-by date has to be before the owner is warned. */
export const NEEDED_SOON_DAYS = 7;

/** Rows per section in the email; the rest are counted. */
const EMAIL_ROWS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** "Tue 20 Oct", in Lagos. */
function formatDay(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** Whether this person's role has a permission, as SQL on users. */
const hasPermission = (key: string) => sql`EXISTS (
  SELECT 1 FROM ${companyRolePermissions} AS crp
  JOIN ${permissions} AS p ON p.id = crp.permission_id
  WHERE crp.company_role_id = ${users.companyRoleId} AND p.key = ${key}
)`;

/**
 * Whether the person joined as `users` can open the deal: the board's
 * scope (DealAccessService.scope), written from the person's side so one
 * query covers everybody.
 */
const canOpenDeal: SQL = sql`(
  ${users.isActive} = true
  AND ${users.companyId} = ${deals.companyId}
  AND EXISTS (
    SELECT 1 FROM ${userStoreAccess} AS usa
    WHERE usa.user_id = ${users.id}
      AND usa.store_id = ${deals.storeId}
      AND usa.is_active = true
  )
  AND ${hasPermission('deals.read')}
  AND (
    ${deals.ownerUserId} = ${users.id}
    OR ${hasPermission('deals.read_all')}
    OR EXISTS (
      SELECT 1 FROM ${dealCollaborators} AS dc
      WHERE dc.deal_id = ${deals.id} AND dc.user_id = ${users.id}
    )
  )
)`;

type Person = {
  companyId: string;
  userId: string;
  email: string;
  firstName: string | null;
};

type DueRow = Person & {
  dealId: string;
  dealTitle: string;
  customerName: string;
  storeName: string;
  stageName: string;
  body: string | null;
  dueAt: Date;
  /** On nobody, and its deal owned by nobody: sent to the managers. */
  unowned: boolean;
};

type SoonRow = Person & {
  dealId: string;
  dealTitle: string;
  customerName: string;
  storeName: string;
  stageName: string;
  neededBy: string;
};

export type ReminderResult = {
  people: number;
  pushes: number;
  emails: number;
  skipped: number;
};

/**
 * The 8:00 summary: for each person, the follow-ups they have due or
 * overdue, and their deals wanted within the week that haven't reached a
 * confirmed stage. One in-app notification and push for each of those,
 * and one email with both, and only on days there's something.
 *
 * A follow-up on nobody, on a deal nobody owns (a website lead waiting
 * to be handed out), goes to everyone who sees every deal in its store,
 * marked as having no owner, rather than to no one.
 *
 * Production only, like every cron (scheduledJobsEnabled). Running twice
 * in a day sends nothing the second time.
 */
@Injectable()
export class FollowUpRemindersService {
  private readonly logger = new Logger(FollowUpRemindersService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly companySettings: CompanySettingsService,
    private readonly notifications: NotificationsService,
    private readonly preferences: NotificationPreferencesService,
    private readonly digest: FollowUpsDigestEmailService,
  ) {}

  @Cron('0 8 * * *', {
    name: 'follow-up-reminders',
    timeZone: 'Africa/Lagos',
  })
  async runDaily(): Promise<void> {
    try {
      const r = await this.sendAll(new Date());
      this.logger.log(
        `[FollowUpReminders] ${r.people} people: ${r.pushes} notifications, ${r.emails} emails, ${r.skipped} already sent today`,
      );
    } catch (err: any) {
      this.logger.error(
        `[FollowUpReminders] Failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sendAll(now: Date): Promise<ReminderResult> {
    const days = followUpDays(now);
    const [due, soon] = await Promise.all([
      this.dueRows(days.tomorrowStart),
      this.neededSoonRows(days.today, addDays(days.today, NEEDED_SOON_DAYS)),
    ]);

    // Only companies with Follow-ups on: switched on and paid for.
    const companyIds = [...new Set([...due, ...soon].map((r) => r.companyId))];
    const enabled = new Set<string>();
    for (const companyId of companyIds) {
      if (await this.companySettings.isPluginEnabled(companyId, 'follow_ups')) {
        enabled.add(companyId);
      }
    }

    const people = new Map<
      string,
      { person: Person; due: DueRow[]; soon: SoonRow[] }
    >();
    const add = (r: DueRow | SoonRow) => {
      if (!enabled.has(r.companyId)) return null;
      let p = people.get(r.userId);
      if (!p) {
        p = {
          person: {
            companyId: r.companyId,
            userId: r.userId,
            email: r.email,
            firstName: r.firstName,
          },
          due: [],
          soon: [],
        };
        people.set(r.userId, p);
      }
      return p;
    };
    for (const r of due) add(r)?.due.push(r);
    for (const r of soon) add(r)?.soon.push(r);

    const result: ReminderResult = {
      people: people.size,
      pushes: 0,
      emails: 0,
      skipped: 0,
    };
    if (!people.size) return result;

    const userIds = [...people.keys()];
    const [alreadySent, emailOff] = await Promise.all([
      this.sentSince(userIds, days.todayStart),
      this.preferences.emailOffUserIds(userIds, 'follow_ups'),
    ]);

    for (const { person, due: dueRows, soon: soonRows } of people.values()) {
      if (alreadySent.has(person.userId)) {
        result.skipped++;
        continue;
      }
      try {
        result.pushes += await this.notify(person, dueRows, soonRows, days);
        if (!emailOff.has(person.userId) && person.email) {
          await this.email(person, dueRows, soonRows, days);
          result.emails++;
        }
      } catch (err: any) {
        this.logger.warn(
          `[FollowUpReminders] Failed for user ${person.userId}: ${err?.message}`,
        );
      }
    }
    return result;
  }

  /**
   * Open follow-ups due before tomorrow, on whoever they're on: the
   * person given it, else the deal's owner, else the store's managers.
   */
  private async dueRows(tomorrowStart: Date): Promise<DueRow[]> {
    return (
      this.db
        .select({
          companyId: deals.companyId,
          userId: users.id,
          email: users.email,
          firstName: users.firstName,
          dealId: deals.id,
          dealTitle: deals.title,
          customerName: customers.displayName,
          storeName: stores.name,
          stageName: pipelineStages.name,
          body: dealActivities.body,
          dueAt: dealActivities.dueAt,
          unowned: sql<boolean>`(${dealActivities.assignedToUserId} IS NULL AND ${deals.ownerUserId} IS NULL)`,
        })
        .from(dealActivities)
        .innerJoin(deals, eq(deals.id, dealActivities.dealId))
        .innerJoin(customers, eq(customers.id, deals.customerId))
        .innerJoin(stores, eq(stores.id, deals.storeId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .innerJoin(
          users,
          sql`(
            ${users.id} = coalesce(${dealActivities.assignedToUserId}, ${deals.ownerUserId})
            OR (
              ${dealActivities.assignedToUserId} IS NULL
              AND ${deals.ownerUserId} IS NULL
              AND ${hasPermission('deals.read_all')}
            )
          )`,
        )
        .where(
          and(
            eq(dealActivities.type, 'follow_up'),
            isNull(dealActivities.doneAt),
            isNull(dealActivities.cancelledAt),
            lt(dealActivities.dueAt, tomorrowStart),
            isNull(deals.archivedAt),
            canOpenDeal,
          ),
        )
        .orderBy(asc(dealActivities.dueAt), asc(deals.createdAt))
        .execute()
        // due_at is set on every follow-up; the where clause rules out null.
        .then((rows) => rows.map((r) => ({ ...r, dueAt: r.dueAt! })))
    );
  }

  /**
   * Live deals wanted within the window, still short of a confirmed stage
   * (one whose follow-up falls on the needed-by date: viewing booked, in
   * production). Told to the owner.
   */
  private neededSoonRows(from: string, to: string): Promise<SoonRow[]> {
    return this.db
      .select({
        companyId: deals.companyId,
        userId: users.id,
        email: users.email,
        firstName: users.firstName,
        dealId: deals.id,
        dealTitle: deals.title,
        customerName: customers.displayName,
        storeName: stores.name,
        stageName: pipelineStages.name,
        neededBy: sql<string>`${deals.neededBy}::text`,
      })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .innerJoin(stores, eq(stores.id, deals.storeId))
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .innerJoin(users, eq(users.id, deals.ownerUserId))
      .where(
        and(
          isNull(deals.archivedAt),
          inArray(pipelineStages.type, ['open', 'on_hold']),
          eq(pipelineStages.followUpOnNeededBy, false),
          gte(deals.neededBy, from),
          lte(deals.neededBy, to),
          canOpenDeal,
        ),
      )
      .orderBy(asc(deals.neededBy), asc(deals.createdAt))
      .execute();
  }

  /** People who already had today's summary, so a rerun skips them. */
  private async sentSince(userIds: string[], since: Date) {
    const rows = await this.db
      .selectDistinct({ userId: notifications.userId })
      .from(notifications)
      .where(
        and(
          inArray(notifications.userId, userIds),
          inArray(notifications.type, ['follow_ups_due', 'deals_needed_soon']),
          gte(notifications.createdAt, since),
        ),
      )
      .execute();
    return new Set(rows.map((r) => r.userId));
  }

  private async notify(
    person: Person,
    due: DueRow[],
    soon: SoonRow[],
    days: ReturnType<typeof followUpDays>,
  ) {
    let sent = 0;
    if (due.length) {
      const copy = dueCopy(due, days.todayStart);
      await this.notifications.create({
        companyId: person.companyId,
        userId: person.userId,
        type: 'follow_ups_due',
        title: copy.title,
        body: copy.body,
        data: {
          overdue: copy.overdue,
          today: copy.today,
          unowned: copy.unowned,
        },
        channel: 'both',
      });
      sent++;
    }
    if (soon.length) {
      const copy = neededSoonCopy(soon);
      await this.notifications.create({
        companyId: person.companyId,
        userId: person.userId,
        type: 'deals_needed_soon',
        title: copy.title,
        body: copy.body,
        data: soon.length === 1 ? { dealId: soon[0].dealId } : {},
        channel: 'both',
      });
      sent++;
    }
    return sent;
  }

  private async email(
    person: Person,
    due: DueRow[],
    soon: SoonRow[],
    days: ReturnType<typeof followUpDays>,
  ) {
    const row = (r: DueRow): FollowUpsDigestRow => ({
      customerName: r.customerName,
      dealTitle: r.dealTitle,
      note: r.body,
      storeName: r.storeName,
      stageName: r.stageName,
      daysOverdue: daysOverdue(r.dueAt, days.todayStart),
      noOwner: r.unowned,
      url: this.digest.dealUrl(r.dealId),
    });
    const overdue = due.filter((r) => r.dueAt < days.todayStart);
    const today = due.filter((r) => r.dueAt >= days.todayStart);
    const neededSoon: NeededSoonDeal[] = soon.map((r) => ({
      customerName: r.customerName,
      dealTitle: r.dealTitle,
      neededBy: formatDay(r.neededBy),
      stageName: r.stageName,
      url: this.digest.dealUrl(r.dealId),
    }));

    await this.digest.send({
      toEmail: person.email,
      firstName: person.firstName,
      storeNames: [...new Set([...due, ...soon].map((r) => r.storeName))],
      overdueCount: overdue.length,
      todayCount: today.length,
      overdue: overdue.slice(0, EMAIL_ROWS).map(row),
      today: today.slice(0, EMAIL_ROWS).map(row),
      neededSoon,
    });
  }
}

/** Whole Lagos days between a due day and today. */
function daysOverdue(dueAt: Date, todayStart: Date) {
  return Math.max(
    0,
    Math.round((todayStart.getTime() - dueAt.getTime()) / DAY_MS),
  );
}

/**
 * The push: "2 overdue and 3 due today. Adaeze Okafor has waited
 * longest: 2 days.", and how many have no owner yet, for a manager.
 */
export function dueCopy(
  due: { dueAt: Date; customerName: string; unowned?: boolean }[],
  todayStart: Date,
) {
  const overdue = due.filter((r) => r.dueAt < todayStart);
  const today = due.length - overdue.length;
  const oldest = overdue[0];
  const waited = oldest
    ? ` ${oldest.customerName} has waited longest: ${plural(daysOverdue(oldest.dueAt, todayStart), 'day')}.`
    : '';

  let body: string;
  if (overdue.length && today) {
    body = `${overdue.length} overdue and ${today} due today.${waited}`;
  } else if (overdue.length) {
    body = `${overdue.length} overdue.${waited}`;
  } else if (today === 1) {
    body = `${due[0].customerName} is due today.`;
  } else {
    body = `${today} due today, starting with ${due[0].customerName}.`;
  }

  const unowned = due.filter((r) => r.unowned).length;
  if (unowned) {
    body +=
      due.length === 1
        ? ' No owner yet.'
        : ` ${unowned} ${unowned === 1 ? 'has' : 'have'} no owner yet.`;
  }
  return {
    title: today ? 'Follow-ups today' : 'Overdue follow-ups',
    body,
    overdue: overdue.length,
    today,
    unowned,
  };
}

/** "Needed soon: Banjo Design Studio", or a count when there are several. */
export function neededSoonCopy(
  soon: { customerName: string; dealTitle: string; neededBy: string }[],
) {
  if (soon.length === 1) {
    const [d] = soon;
    return {
      title: `Needed soon: ${d.customerName}`,
      body: `Wanted by ${formatDay(d.neededBy)} and not confirmed yet. ${d.dealTitle}.`,
    };
  }
  const first = soon[0];
  return {
    title: `Needed soon: ${plural(soon.length, 'deal')}`,
    body: `Wanted within the week and not confirmed yet, starting with ${first.customerName} by ${formatDay(first.neededBy)}.`,
  };
}
