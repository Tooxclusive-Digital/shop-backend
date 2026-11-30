import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { customers, deals } from 'src/infrastructure/drizzle/schema';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import type { DealActor } from './deal-access.service';
import { personNames } from './deal-collaborators';

function formatDay(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/**
 * Tells people when a deal or a follow-up becomes theirs: in the app and
 * on their phone, under the Follow-ups category. Never told about what
 * they did themselves, and never in the way of the change: a failure is
 * logged, not thrown.
 */
@Injectable()
export class DealNotifier {
  private readonly logger = new Logger(DealNotifier.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly notifications: NotificationsService,
  ) {}

  /** Added to a deal by someone else. */
  async addedToDeal(actor: DealActor, dealId: string, userId: string) {
    if (userId === actor.id) return;
    await this.safely(async () => {
      const [ctx, who] = await Promise.all([
        this.deals([dealId]),
        this.name(actor.id),
      ]);
      const deal = ctx[0];
      if (!deal) return;
      await this.notifications.create({
        companyId: actor.companyId,
        storeId: deal.storeId,
        userId,
        type: 'added_to_deal',
        title: `${who} added you to a deal`,
        body: `${deal.customerName} · ${deal.title}`,
        data: { dealId },
        channel: 'both',
      });
    });
  }

  /** Deals made or handed over to someone else: one message per person. */
  async handedOver(actor: DealActor, dealIds: string[], userId: string) {
    if (userId === actor.id || !dealIds.length) return;
    await this.safely(async () => {
      const [list, who] = await Promise.all([
        this.deals(dealIds),
        this.name(actor.id),
      ]);
      if (!list.length) return;
      const [first] = list;
      await this.notifications.create({
        companyId: actor.companyId,
        storeId: first.storeId,
        userId,
        type: 'added_to_deal',
        title:
          list.length === 1
            ? `${who} handed you a deal`
            : `${who} handed you ${list.length} deals`,
        body:
          list.length === 1
            ? `${first.customerName} · ${first.title}`
            : `${first.customerName} and ${list.length - 1} more. They're yours now.`,
        data: list.length === 1 ? { dealId: first.id } : {},
        channel: 'both',
      });
    });
  }

  /**
   * Someone left (CentaHR offboarded them) and their open deals and
   * follow-ups are now this person's. One message for the lot.
   */
  async leaverHandedOver(p: {
    companyId: string;
    leaverName: string;
    dealIds: string[];
    followUps: number;
    userId: string;
  }) {
    if (!p.dealIds.length && !p.followUps) return;
    await this.safely(async () => {
      const list = p.dealIds.length ? await this.deals(p.dealIds) : [];
      const parts = [
        list.length
          ? `${list.length} open deal${list.length === 1 ? '' : 's'}`
          : null,
        p.followUps
          ? `${p.followUps} follow-up${p.followUps === 1 ? '' : 's'}`
          : null,
      ].filter(Boolean);
      await this.notifications.create({
        companyId: p.companyId,
        storeId: list[0]?.storeId,
        userId: p.userId,
        type: 'added_to_deal',
        title: `${p.leaverName}'s deals are yours now`,
        body: `${p.leaverName} has left. Their ${parts.join(' and ')} now belong to you.`,
        data: list.length === 1 ? { dealId: list[0].id } : {},
        channel: 'both',
      });
    });
  }

  /** A follow-up given to someone else. */
  async followUpAssigned(
    actor: DealActor,
    p: { dealId: string; userId: string; dueOn: string; body: string | null },
  ) {
    if (p.userId === actor.id) return;
    await this.safely(async () => {
      const [ctx, who] = await Promise.all([
        this.deals([p.dealId]),
        this.name(actor.id),
      ]);
      const deal = ctx[0];
      if (!deal) return;
      await this.notifications.create({
        companyId: actor.companyId,
        storeId: deal.storeId,
        userId: p.userId,
        type: 'follow_up_assigned',
        title: `${who} gave you a follow-up`,
        body: `${deal.customerName}: ${p.body?.trim() || 'Follow up'}. Due ${formatDay(p.dueOn)}.`,
        data: { dealId: p.dealId },
        channel: 'both',
      });
    });
  }

  private async deals(ids: string[]) {
    return this.db
      .select({
        id: deals.id,
        storeId: deals.storeId,
        title: deals.title,
        customerName: customers.displayName,
      })
      .from(deals)
      .innerJoin(customers, eq(customers.id, deals.customerId))
      .where(inArray(deals.id, ids))
      .execute();
  }

  private async name(userId: string) {
    return (await personNames(this.db, [userId])).get(userId) ?? 'Someone';
  }

  private async safely(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err: any) {
      this.logger.warn(`Deal notification failed: ${err?.message}`);
    }
  }
}
