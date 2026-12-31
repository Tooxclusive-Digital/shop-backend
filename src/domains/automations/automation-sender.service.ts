import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { automationActions, stores } from 'src/infrastructure/drizzle/schema';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PublicInvoicesService } from 'src/domains/finance/public-invoices/public-invoices.service';
import { StoreMessageService } from 'src/domains/notification/email/services/store-message.service';
import { DealActivitiesService } from 'src/domains/pipeline/deal-activities.service';
import { lagosToday } from 'src/domains/pipeline/follow-up-rules';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { EMAIL_CREDIT_COST } from 'src/domains/subscriptions/credits/inputs/credits.types';
import {
  becauseFor,
  fillMessage,
  longDay,
  money,
  subjectFor,
  supplierMessage,
  TEMPLATES,
  type MessageKind,
} from './automation-messages';
import {
  DEFAULT_QUOTE_MESSAGE,
  type Channel,
  type RuleSetting,
} from './automation-rules';
import type { QueueItem, StockLine } from './automation-queue.service';

export type StoreContext = {
  companyId: string;
  storeId: string;
  name: string;
  url: string | null;
};

export type EmailResult = 'sent' | 'taken' | 'no_credits' | 'failed';

/** Drafts AI writes for a company in a day, before the template takes over. */
const DRAFTS_A_DAY = 200;
const DRAFT_TTL_SECONDS = 6 * 60 * 60;
/** A send that never reported back is put in front of a person. */
const STUCK_MS = 60 * 60 * 1000;

export function kindOf(item: Pick<QueueItem, 'rule' | 'step'>): MessageKind {
  switch (item.rule) {
    case 'reply':
    case 'quote':
    case 'invoice':
    case 'stock':
      return item.rule;
    case 'after':
      return item.step === 'check' ? 'check' : 'thanks';
    default:
      throw new BadRequestException("This one isn't a message");
  }
}

/**
 * Writes and sends an automation's messages, whether it sends them itself
 * or a person does, and keeps the record of each. One row per message and
 * subject, taken before anything goes out, so nobody gets it twice.
 */
@Injectable()
export class AutomationSenderService {
  private readonly logger = new Logger(AutomationSenderService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly stores: StoresService,
    private readonly credits: CreditService,
    private readonly email: StoreMessageService,
    private readonly invoices: PublicInvoicesService,
    private readonly activities: DealActivitiesService,
    private readonly ai: AiServiceClient,
  ) {}

  async store(companyId: string, storeId: string): Promise<StoreContext> {
    const [store] = await this.db
      .select({ name: stores.name })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    let url: string | null = null;
    try {
      ({ url } = await this.stores.getPrimaryStoreUrl(companyId, storeId));
    } catch {
      // Removed meanwhile: the message goes without a link.
    }
    return { companyId, storeId, name: store?.name ?? 'our shop', url };
  }

  /** The template with this customer's details in it. */
  compose(
    item: QueueItem,
    setting: RuleSetting,
    channel: Channel,
    store: StoreContext,
    sender: string | null,
    now: Date = new Date(),
  ): string {
    const kind = kindOf(item);
    if (kind === 'stock') {
      return supplierMessage(item.data.lines as StockLine[]);
    }
    const own = kind === 'quote' ? (setting.config.message as string) : null;
    const template =
      own && own !== DEFAULT_QUOTE_MESSAGE ? own : TEMPLATES[kind][channel];
    return fillMessage(template, {
      'first name': item.firstName,
      items: (item.data.items as string) || null,
      date: this.date(item, now),
      store: store.name,
      sender: sender?.trim() || 'the team',
      amount: item.amountMinor ? money(item.amountMinor, item.currency) : null,
      number: (item.data.number as string) || null,
    });
  }

  /** The date a message mentions: never a quote's that has passed. */
  private date(item: QueueItem, now: Date): string | null {
    if (item.rule === 'invoice') return longDay(item.since, now);
    const until = item.data.expiresAt as string | null;
    if (!until || new Date(until) <= now) return null;
    return longDay(new Date(until), now);
  }

  /**
   * The words put in front of a person to read before they send them. AI
   * writes them where it can; the template stands in when it can't, or
   * when the store has written its own.
   */
  async draft(
    item: QueueItem,
    setting: RuleSetting,
    channel: Channel,
    store: StoreContext,
    sender: { id: string; name: string | null },
  ): Promise<{ message: string; ai: boolean }> {
    const template = this.compose(item, setting, channel, store, sender.name);
    const kind = kindOf(item);
    const own =
      kind === 'quote' && setting.config.message !== DEFAULT_QUOTE_MESSAGE;
    if (kind === 'stock' || own) return { message: template, ai: false };

    const key = `automation-draft:${item.dedupeKey}:${channel}:${sender.id}`;
    const kept = await this.cache.get<string>(key);
    if (kept) return { message: kept, ai: true };

    const usedKey = `automation-drafts:${store.companyId}:${lagosToday()}`;
    const used = Number((await this.cache.get<number>(usedKey)) ?? 0);
    if (used >= DRAFTS_A_DAY) return { message: template, ai: false };

    try {
      const { message } = await this.ai.post<{ message: string }>(
        '/writing/message',
        {
          kind,
          channel,
          storeName: store.name,
          senderName: sender.name ?? undefined,
          firstName: item.firstName ?? undefined,
          items: (item.data.items as string) || undefined,
          amount: item.amountMinor
            ? money(item.amountMinor, item.currency)
            : undefined,
          date: this.date(item, new Date()) ?? undefined,
          number: (item.data.number as string) || undefined,
          customerNote: (item.data.note as string) || undefined,
          again: item.step === 'second' || undefined,
          template,
        },
        'The message could not be written',
      );
      if (!message?.trim()) return { message: template, ai: false };
      await this.cache.set(key, message, { ttlSeconds: DRAFT_TTL_SECONDS });
      await this.cache.set(usedKey, used + 1, { ttlSeconds: 24 * 60 * 60 });
      return { message, ai: true };
    } catch (err: any) {
      this.logger.warn(`[Automations] Draft fell back: ${err?.message}`);
      return { message: template, ai: false };
    }
  }

  /**
   * Takes an item, so nothing else can act on it. Null when someone (or
   * the sweep) already has. One whose email failed can be taken again.
   */
  async claim(
    item: QueueItem,
    store: Pick<StoreContext, 'companyId' | 'storeId'>,
    values: {
      status: 'sending' | 'done' | 'skipped';
      channel?: Channel | null;
      message?: string | null;
      userId: string | null;
      data?: Record<string, unknown>;
    },
  ): Promise<string | null> {
    const fields = {
      status: values.status,
      channel: values.channel ?? null,
      message: values.message ?? null,
      byUserId: values.userId,
      data: values.data ?? {},
      createdAt: new Date(),
    };
    const [row] = await this.db
      .insert(automationActions)
      .values({
        companyId: store.companyId,
        storeId: store.storeId,
        rule: item.rule,
        subjectId: item.subjectId,
        step: item.step,
        dedupeKey: item.dedupeKey,
        dealId: item.dealId,
        name: item.name,
        ...fields,
      })
      .onConflictDoUpdate({
        target: [automationActions.storeId, automationActions.dedupeKey],
        set: fields,
        setWhere: eq(automationActions.status, 'failed'),
      })
      .returning({ id: automationActions.id })
      .execute();
    return row?.id ?? null;
  }

  /** Emails one customer, and records it. `userId` is null when it's the
   *  automation sending. */
  async sendEmail(
    item: QueueItem,
    store: StoreContext,
    message: string,
    userId: string | null,
    /** Whose name an invoice link is made in. */
    linkedBy: string | null,
  ): Promise<EmailResult> {
    const kind = kindOf(item);
    if (kind === 'stock' || !item.email) return 'failed';
    const id = await this.claim(item, store, {
      status: 'sending',
      channel: 'email',
      message,
      userId,
      // Whose day this counts towards (AutomationSweepService).
      data: { to: item.email.toLowerCase() },
    });
    if (!id) return 'taken';

    try {
      await this.credits.debit(
        store.companyId,
        EMAIL_CREDIT_COST,
        'email',
        'automation',
        id,
      );
    } catch (err: any) {
      // Not sent, so it's still waiting: it goes once they top up.
      await this.release(id);
      this.logger.warn(
        `[Automations] No credits for company ${store.companyId}: ${err?.message}`,
      );
      return 'no_credits';
    }

    try {
      await this.email.send({
        companyId: store.companyId,
        storeId: store.storeId,
        storeName: store.name,
        to: item.email,
        subject: subjectFor(kind, store.name, item.data.number as string),
        message,
        button: await this.invoiceButton(item, store, linkedBy ?? userId),
        because: becauseFor(kind, store.name),
      });
    } catch (err: any) {
      await this.db
        .update(automationActions)
        .set({ status: 'failed', data: { error: String(err?.message) } })
        .where(eq(automationActions.id, id))
        .execute();
      await this.credits
        .refund(
          store.companyId,
          EMAIL_CREDIT_COST,
          'email',
          'automation',
          id,
          'The email could not be sent',
        )
        .catch(() => undefined);
      this.logger.warn(
        `[Automations] Email failed for ${item.rule} ${item.subjectId}: ${err?.message}`,
      );
      return 'failed';
    }

    await this.db
      .update(automationActions)
      .set({ status: 'done' })
      .where(eq(automationActions.id, id))
      .execute();
    await this.onDeal(item, 'email', message, userId);
    return 'sent';
  }

  /** Someone sent it on WhatsApp themselves, and said so. */
  async sentByHand(
    item: QueueItem,
    store: Pick<StoreContext, 'companyId' | 'storeId'>,
    message: string | null,
    userId: string,
  ): Promise<string | null> {
    const id = await this.claim(item, store, {
      status: 'done',
      channel: 'whatsapp',
      message,
      userId,
      data:
        item.rule === 'stock'
          ? { variantIds: item.data.variantIds }
          : undefined,
    });
    if (id) await this.onDeal(item, 'whatsapp', message, userId);
    return id;
  }

  async release(id: string) {
    await this.db
      .delete(automationActions)
      .where(eq(automationActions.id, id))
      .execute();
  }

  /** Sends that never reported back, handed to a person to look at. */
  async releaseStuck(now: Date) {
    await this.db
      .update(automationActions)
      .set({
        status: 'failed',
        data: sql`${automationActions.data} || '{"error":"stuck"}'::jsonb`,
      })
      .where(
        and(
          eq(automationActions.status, 'sending'),
          lt(automationActions.createdAt, new Date(now.getTime() - STUCK_MS)),
        ),
      )
      .execute();
  }

  /** On the deal's timeline, ticking off the follow-up it answers. Never
   *  in the way: the customer has the message whatever happens here. */
  private async onDeal(
    item: QueueItem,
    type: Channel,
    message: string | null,
    userId: string | null,
  ) {
    if (!item.dealId) return;
    try {
      await this.activities.recordMessage({
        dealId: item.dealId,
        type,
        body: message?.trim() || 'Sent a message',
        userId,
        rule: item.rule,
      });
    } catch (err: any) {
      this.logger.error(
        `[Automations] Could not log a message on deal ${item.dealId}: ${err?.message}`,
      );
    }
  }

  private async invoiceButton(
    item: QueueItem,
    store: StoreContext,
    createdBy: string | null,
  ) {
    if (item.rule !== 'invoice' || !store.url || !createdBy) return null;
    try {
      const link = await this.invoices.ensureLink({
        companyId: store.companyId,
        invoiceId: item.subjectId,
        createdBy,
      });
      // One the store switched off stays off.
      if (!link.enabled) return null;
      return {
        label: 'View invoice',
        href: `${store.url.replace(/\/+$/, '')}/i/${link.token}`,
      };
    } catch {
      return null;
    }
  }
}
