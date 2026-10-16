import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  contactMessages,
  dealActivities,
  deals,
  pipelineStages,
  quoteRequestItems,
  quoteRequests,
  stores,
} from 'src/infrastructure/drizzle/schema';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { DealAccessService, TxOrDb } from './deal-access.service';
import { DealsService } from './deals.service';
import { PipelineService } from './pipeline.service';
import {
  addDays,
  decideFollowUp,
  lagosDayStart,
  lagosToday,
} from './follow-up-rules';
import { createFollowUp, syncNextFollowUp } from './deal-follow-ups';
import { titleFromLines } from './deal-products.service';
import { lineName } from './deal-line-name';
import { syncDealWithQuote } from './deal-value';

type Lead = {
  companyId: string;
  storeId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  /** The deal's name when it opens one. */
  title: string;
  /** The customer's own words, for the timeline. */
  body: string | null;
  /**
   * Their subject line: the new deal's name, or above the message when
   * it goes on a deal they already have.
   */
  subject?: string | null;
  /** What it came from, on the timeline row: the message or the quote. */
  meta: Record<string, unknown>;
  /** The follow-up an existing deal gets, so the reply isn't missed. */
  reply: string;
  /**
   * Whether the message or quote is on a deal already. Asked under the
   * store's lock, so a repeated event opens nothing.
   */
  taken: (tx: TxOrDb) => Promise<boolean>;
  /** Puts the message or quote on its deal. */
  link: (tx: TxOrDb, dealId: string, customerId: string) => Promise<void>;
};

const LIVE_TYPES = ['open', 'on_hold'] as const;

/**
 * Website enquiries and storefront quote requests, as deals: each opens
 * one in the store's website-leads pipeline (Settings → Pipelines), at
 * its first stage, owned by the lead owner set there or by nobody, with
 * the stage's first follow-up. Someone with a live deal already gets the
 * message on that deal instead, and a follow-up to reply.
 *
 * The customer is found by phone, then email, or created; an existing
 * customer's details are never changed.
 *
 * Events arrive after the message or quote has committed, and the
 * merchant's email has already gone. A failure here is logged and
 * reaches no one; only companies with Follow-ups on get deals.
 */
@Injectable()
export class WebsiteLeads {
  private readonly logger = new Logger(WebsiteLeads.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly pipeline: PipelineService,
    private readonly deals: DealsService,
    private readonly access: DealAccessService,
    private readonly companySettings: CompanySettingsService,
    private readonly cache: CacheService,
  ) {}

  @OnEvent('enquiry.received', { async: true })
  async onEnquiry(e: DomainEventPayloads['enquiry.received']) {
    await this.safely('enquiry.received', async () => {
      const [m] = await this.db
        .select()
        .from(contactMessages)
        .where(
          and(
            eq(contactMessages.companyId, e.companyId),
            eq(contactMessages.id, e.contactMessageId),
          ),
        )
        .limit(1)
        .execute();
      if (!m || m.dealId) return;

      await this.take({
        companyId: e.companyId,
        storeId: e.storeId,
        name: m.name,
        email: m.email,
        phone: m.phone,
        title: m.subject?.trim() || 'Website enquiry',
        subject: m.subject?.trim() || null,
        body: enquiryBody(m),
        meta: { contactMessageId: m.id },
        reply: 'Reply to their website enquiry',
        taken: async (tx) => {
          const [row] = await tx
            .select({ dealId: contactMessages.dealId })
            .from(contactMessages)
            .where(eq(contactMessages.id, m.id))
            .execute();
          return !!row?.dealId;
        },
        link: async (tx, dealId) => {
          await tx
            .update(contactMessages)
            .set({ dealId, updatedAt: new Date() })
            .where(eq(contactMessages.id, m.id))
            .execute();
        },
      });
    });
  }

  @OnEvent('quote.requested', { async: true })
  async onQuoteRequested(e: DomainEventPayloads['quote.requested']) {
    await this.safely('quote.requested', async () => {
      const [q] = await this.db
        .select({
          id: quoteRequests.id,
          quoteNumber: quoteRequests.quoteNumber,
          dealId: quoteRequests.dealId,
          name: quoteRequests.customerName,
          email: quoteRequests.customerEmail,
          note: quoteRequests.customerNote,
          deletedAt: quoteRequests.deletedAt,
        })
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.companyId, e.companyId),
            eq(quoteRequests.id, e.quoteId),
          ),
        )
        .limit(1)
        .execute();
      if (!q || q.dealId || q.deletedAt) return;

      const items = await this.db
        .select({
          name: quoteRequestItems.nameSnapshot,
          variant: quoteRequestItems.variantSnapshot,
        })
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, q.id),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .orderBy(asc(quoteRequestItems.position))
        .execute();

      await this.take({
        companyId: e.companyId,
        storeId: e.storeId,
        name: q.name,
        email: q.email,
        phone: null,
        title:
          titleFromLines(
            items.map((i) => ({ name: lineName(i.name, i.variant) })),
          ) ?? 'Quote request',
        body: q.note?.trim() || null,
        meta: { quoteId: q.id, quoteNumber: q.quoteNumber },
        reply: 'Reply to their quote request',
        taken: async (tx) => {
          const [row] = await tx
            .select({ dealId: quoteRequests.dealId })
            .from(quoteRequests)
            .where(eq(quoteRequests.id, q.id))
            .execute();
          return !!row?.dealId;
        },
        // The quote joins the deal, and its customer is the deal's when
        // it had none, so it converts to an order for the right person.
        // Its lines and total then become the deal's, as for any quote.
        link: async (tx, dealId, customerId) => {
          await tx
            .update(quoteRequests)
            .set({
              dealId,
              customerId: sql`coalesce(${quoteRequests.customerId}, ${customerId}::uuid)`,
            })
            .where(eq(quoteRequests.id, q.id))
            .execute();
          await syncDealWithQuote(tx, dealId);
        },
      });
    });
  }

  private async take(lead: Lead) {
    if (
      !(await this.companySettings.isPluginEnabled(
        lead.companyId,
        'follow_ups',
      ))
    ) {
      return;
    }

    const result = await this.db.transaction(async (tx) => {
      // One lead at a time per store: two messages from the same person
      // at once find the same deal, rather than opening two.
      await tx.execute(
        sql`SELECT ${stores.id} FROM ${stores} WHERE ${stores.id} = ${lead.storeId} FOR UPDATE`,
      );
      const setting = await this.pipeline.websiteLeadsSetting(
        lead.companyId,
        lead.storeId,
        tx,
      );
      if (!setting.pipelineId || (await lead.taken(tx))) return null;

      const customer = await this.deals.resolveCustomer(tx, lead.companyId, {
        storeId: lead.storeId,
        customer: {
          name: lead.name?.trim() || lead.email || 'Website visitor',
          email: lead.email,
          phone: usablePhone(lead.phone),
        },
      });

      const live = await this.liveDeal(tx, lead, customer.id);
      const dealId = live
        ? await this.addToDeal(tx, lead, live)
        : await this.openDeal(tx, lead, customer.id, setting);
      await lead.link(tx, dealId, customer.id);
      return { dealId, createdCustomer: customer.created };
    });

    if (result?.createdCustomer) {
      await this.cache.bumpCompanyVersion(lead.companyId);
    }
  }

  /** The customer's most recently touched live deal in the store. */
  private async liveDeal(tx: TxOrDb, lead: Lead, customerId: string) {
    const [deal] = await tx
      .select({
        id: deals.id,
        ownerUserId: deals.ownerUserId,
        version: deals.version,
      })
      .from(deals)
      .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
      .where(
        and(
          eq(deals.companyId, lead.companyId),
          eq(deals.storeId, lead.storeId),
          eq(deals.customerId, customerId),
          isNull(deals.archivedAt),
          inArray(pipelineStages.type, [...LIVE_TYPES]),
        ),
      )
      .orderBy(desc(deals.updatedAt))
      .limit(1)
      .for('update', { of: deals })
      .execute();
    return (deal ?? null) as {
      id: string;
      ownerUserId: string | null;
      version: number;
    } | null;
  }

  /**
   * The message on the deal they already have, and a follow-up to reply
   * by tomorrow unless one is already due by then.
   */
  private async addToDeal(
    tx: TxOrDb,
    lead: Lead,
    deal: { id: string; ownerUserId: string | null; version: number },
  ) {
    await tx
      .insert(dealActivities)
      .values({
        companyId: lead.companyId,
        dealId: deal.id,
        type: 'note',
        body: lead.subject
          ? [`Subject: ${lead.subject}`, lead.body].filter(Boolean).join('\n\n')
          : lead.body,
        createdByUserId: null,
        meta: { source: 'website', ...lead.meta },
      })
      .execute();

    const tomorrow = addDays(lagosToday(), 1);
    const [soon] = await tx
      .select({ id: dealActivities.id })
      .from(dealActivities)
      .where(
        and(
          eq(dealActivities.dealId, deal.id),
          eq(dealActivities.type, 'follow_up'),
          isNull(dealActivities.doneAt),
          isNull(dealActivities.cancelledAt),
          lt(dealActivities.dueAt, lagosDayStart(addDays(tomorrow, 1))),
        ),
      )
      .limit(1)
      .execute();
    if (!soon) {
      await createFollowUp(tx, {
        companyId: lead.companyId,
        dealId: deal.id,
        day: tomorrow,
        body: lead.reply,
        assignedToUserId: deal.ownerUserId,
        createdByUserId: null,
      });
    }

    await syncNextFollowUp(tx, deal.id);
    await tx
      .update(deals)
      .set({ version: deal.version + 1, updatedAt: new Date() })
      .where(eq(deals.id, deal.id))
      .execute();
    return deal.id;
  }

  /** A new deal at the pipeline's first open stage. */
  private async openDeal(
    tx: TxOrDb,
    lead: Lead,
    customerId: string,
    setting: { pipelineId: string | null; ownerUserId: string | null },
  ) {
    const stages = await this.pipeline.listStages(
      lead.companyId,
      setting.pipelineId!,
      tx,
    );
    const stage = stages.find((s) => s.type === 'open')!;
    const ownerUserId = await this.owner(lead, setting.ownerUserId);

    const [store] = await tx
      .select({ currency: stores.defaultCurrency })
      .from(stores)
      .where(eq(stores.id, lead.storeId))
      .limit(1)
      .execute();

    const [deal] = await tx
      .insert(deals)
      .values({
        companyId: lead.companyId,
        storeId: lead.storeId,
        customerId,
        pipelineId: setting.pipelineId!,
        stageId: stage.id,
        title: lead.title.slice(0, 160),
        valueMinor: 0,
        valueFollowsProducts: true,
        currency: store?.currency ?? 'NGN',
        ownerUserId,
        source: 'website',
        createdByUserId: null,
      })
      .returning({ id: deals.id })
      .execute();

    await tx
      .insert(dealActivities)
      .values({
        companyId: lead.companyId,
        dealId: deal.id,
        type: 'created',
        body: lead.body,
        createdByUserId: null,
        meta: {
          source: 'website',
          stageId: stage.id,
          stageName: stage.name,
          ...lead.meta,
        },
      })
      .execute();

    // The stage's own first follow-up; a stage without a default gets
    // tomorrow, as nobody is there to pick a date.
    const today = lagosToday();
    const decision = decideFollowUp({ stage, today });
    await createFollowUp(tx, {
      companyId: lead.companyId,
      dealId: deal.id,
      day: decision.kind === 'date' ? decision.day : addDays(today, 1),
      assignedToUserId: ownerUserId,
      createdByUserId: null,
    });
    await syncNextFollowUp(tx, deal.id);
    return deal.id as string;
  }

  /**
   * The lead owner, while they can still work on deals in the store.
   * Otherwise nobody: a lead waiting to be handed out beats one lost
   * because its owner left.
   */
  private async owner(lead: Lead, ownerUserId: string | null) {
    if (!ownerUserId) return null;
    try {
      await this.access.assertAssignable(
        lead.companyId,
        lead.storeId,
        ownerUserId,
      );
      return ownerUserId;
    } catch {
      return null;
    }
  }

  private async safely(event: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(
        `[WebsiteLeads] ${event} failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}

/** A phone worth matching on, or none: a typo shouldn't lose the lead. */
function usablePhone(raw: string | null) {
  const phone = raw?.trim();
  if (!phone) return null;
  return parsePhoneNumberFromString(phone, 'NG')?.isPossible() ? phone : null;
}

/** The message as the merchant reads it on the deal. */
function enquiryBody(m: { company: string | null; message: string }) {
  return [m.company?.trim() && `Company: ${m.company.trim()}`, m.message.trim()]
    .filter(Boolean)
    .join('\n\n');
}
