import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { automationActions, deals } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { User } from 'src/domains/iam/types/user.type';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { DealNotifier } from 'src/domains/pipeline/deal-notifier.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { ReviewRequestsService } from 'src/domains/reviews/review-requests.service';
import { EMAIL_CREDIT_COST } from 'src/domains/subscriptions/credits/inputs/credits.types';
import {
  AutomationLogService,
  LogEntry,
  doneCounts,
} from './automation-log.service';
import {
  AutomationQueueService,
  NO_NAME,
  QueueItem,
  channelFor,
  goesByItself,
  waitsForPerson,
} from './automation-queue.service';
import {
  RULE_KEYS,
  RULES,
  resolveSetting,
  settingProblem,
  type RuleConfig,
  type RuleKey,
  type RuleMode,
  type RuleSetting,
} from './automation-rules';
import {
  AutomationSenderService,
  StoreContext,
} from './automation-sender.service';
import { AutomationSettingsService } from './automation-settings.service';
import { trailFor } from './automation-trail';
import { shareEvenly } from './share-evenly';

export type ActInput = {
  storeId: string;
  action: 'email' | 'sent' | 'skip' | 'close' | 'keep' | 'mark_sent';
  items: { id: string; step: string }[];
  /** The message as the person left it, when there's one item. */
  message?: string;
};

type Failed = { id: string; name: string; message: string };
type Moved = { dealId: string; from: string | null; to: string };

/** What each automation's items can have done to them. */
const ACTIONS: Partial<Record<RuleKey, readonly ActInput['action'][]>> = {
  reply: ['email', 'sent', 'skip'],
  quote: ['email', 'sent', 'skip'],
  invoice: ['email', 'sent', 'skip'],
  after: ['email', 'sent', 'skip'],
  quiet: ['close', 'keep'],
  orders: ['mark_sent', 'skip'],
  stock: ['sent', 'skip'],
};
const WAITING_TTL_SECONDS = 120;
/** How far back "the last thing it did" looks. */
const LAST_DAYS = 30;

/** The Automations page: what each one is set to, what's waiting for a
 *  person, and doing it. */
@Injectable()
export class AutomationsService {
  private readonly logger = new Logger(AutomationsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly access: DealAccessService,
    private readonly companySettings: CompanySettingsService,
    private readonly settings: AutomationSettingsService,
    private readonly queue: AutomationQueueService,
    private readonly sender: AutomationSenderService,
    private readonly log: AutomationLogService,
    private readonly moves: DealMovesService,
    private readonly deals: DealsService,
    private readonly notifier: DealNotifier,
    private readonly orders: OrdersService,
    private readonly reviews: ReviewRequestsService,
  ) {}

  // ── Who's asking ──────────────────────────────────────────────────────────

  private canManage(user: User) {
    return user.permissions.includes('settings.manage_general');
  }

  private seesEveryone(user: User) {
    return this.access.canReadAll(user) || this.canManage(user);
  }

  /**
   * The automations this person sees. A salesperson sees the ones that
   * work on deals, and only their own deals in them; the shop's own
   * (orders, invoices, stock) are for whoever looks after everyone's.
   */
  private async visible(user: User, storeId: string) {
    await this.access.assertStoreAccess(user, storeId);
    const crm =
      user.permissions.includes('deals.read') &&
      (await this.companySettings.isPluginEnabled(
        user.companyId,
        'follow_ups',
      ));
    const invoicing = await this.companySettings.isPluginEnabled(
      user.companyId,
      'invoicing',
    );
    const everyone = this.seesEveryone(user);
    const keys = RULE_KEYS.filter((key) => {
      const rule = RULES[key];
      if (!user.permissions.includes(rule.permission)) return false;
      if (rule.crm) return crm;
      if (key === 'invoice' && !invoicing) return false;
      return everyone;
    });
    if (!keys.length) {
      throw new ForbiddenException("You don't have any automations here");
    }
    return { keys, everyone, crm };
  }

  private async assertRule(user: User, storeId: string, rule: RuleKey) {
    const view = await this.visible(user, storeId);
    if (!view.keys.includes(rule)) {
      throw new ForbiddenException("You can't use this automation");
    }
    return view;
  }

  /** Whose deals to read: a salesperson's own, or whoever was picked. */
  private scope(user: User, person?: string | null) {
    return {
      userId: this.access.canReadAll(user) ? (person ?? null) : user.id,
    };
  }

  // ── The page ──────────────────────────────────────────────────────────────

  /** Reviews and carts are switches that live in Plugins: read there. */
  private async allSettings(companyId: string, storeId: string) {
    const [all, review, reviewOn, cartOn] = await Promise.all([
      this.settings.all(storeId),
      this.reviews.getSettings(companyId),
      this.companySettings.isPluginOnForStore(companyId, 'reviews', storeId),
      this.companySettings.isPluginEnabled(companyId, 'abandoned_carts'),
    ]);
    all.review = {
      mode: review.requestEmails && reviewOn ? 'auto' : 'off',
      config: {},
    };
    all.cart = { mode: cartOn ? 'auto' : 'off', config: {} };
    return { all, reviewOn };
  }

  async board(user: User, storeId: string, person?: string | null) {
    const { keys, everyone, crm } = await this.visible(user, storeId);
    const scope = this.scope(user, person);
    const now = new Date();
    const [{ all, reviewOn }, team, log] = await Promise.all([
      this.allSettings(user.companyId, storeId),
      crm ? this.team(user, storeId) : Promise.resolve([]),
      this.log.list(user.companyId, storeId, {
        userId: scope.userId,
        days: LAST_DAYS,
        now,
      }),
    ]);

    const done = doneCounts(log, now);
    const rules = await Promise.all(
      keys.map(async (key) => {
        const setting = all[key];
        // One person's view is their deals: the shop's own work isn't
        // anyone's in particular.
        const items =
          person && !RULES[key].crm
            ? []
            : (await this.queue.list(storeId, key, setting, scope, now)).filter(
                (i) => waitsForPerson(i, setting),
              );
        const last = log.find((e) => e.rule === key) ?? null;
        return {
          key,
          mode: setting.mode,
          modes: RULES[key].modes,
          config: setting.config,
          waiting: items.length,
          // Who it is, when there's only the one, so the card can say.
          waitingFor:
            items.length === 1 && items[0].name !== NO_NAME
              ? items[0].name
              : null,
          done: done(key),
          last: last ? { text: last.text, at: last.at } : null,
          // Reviews has to be on before it can ask for one.
          needs: key === 'review' && !reviewOn ? 'reviews_plugin' : null,
        };
      }),
    );

    return {
      canManage: this.canManage(user),
      seesEveryone: everyone && this.access.canReadAll(user),
      crm,
      team,
      rules,
      waiting: rules.reduce((n, r) => n + r.waiting, 0),
      // What it did by itself lately, for the board to play back.
      recent: log.filter((e) => e.byItself).slice(0, 8),
      emailCredits: EMAIL_CREDIT_COST,
    };
  }

  /** How many are waiting for this person, for the sidebar. */
  async waiting(user: User, storeId: string): Promise<{ count: number }> {
    const count = await this.cache.getOrSetVersioned(
      user.companyId,
      ['automations', 'waiting', storeId, user.id],
      async () => {
        let keys: RuleKey[];
        try {
          ({ keys } = await this.visible(user, storeId));
        } catch (err) {
          if (err instanceof ForbiddenException) return 0;
          throw err;
        }
        const all = await this.settings.all(storeId);
        const counts = await Promise.all(
          keys.map(
            async (key) =>
              (
                await this.queue.list(storeId, key, all[key], this.scope(user))
              ).filter((i) => waitsForPerson(i, all[key])).length,
          ),
        );
        return counts.reduce((a, b) => a + b, 0);
      },
      { ttlSeconds: WAITING_TTL_SECONDS },
    );
    return { count };
  }

  private async team(user: User, storeId: string) {
    const [people, owners] = await Promise.all([
      this.access.assignableQuery(user.companyId, storeId).execute(),
      this.db
        .selectDistinct({ id: deals.ownerUserId })
        .from(deals)
        .where(
          and(
            eq(deals.storeId, storeId),
            sql`${deals.updatedAt} > now() - interval '90 days'`,
          ),
        )
        .execute(),
    ]);
    const selling = new Set(owners.map((o) => o.id));
    return people
      .map((p) => ({
        id: p.id,
        name: p.name ?? p.email,
        // Owns deals here: who to offer first when sharing work out.
        selling: selling.has(p.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async history(user: User, storeId: string): Promise<LogEntry[]> {
    await this.visible(user, storeId);
    return this.log.list(user.companyId, storeId, {
      userId: this.scope(user).userId,
    });
  }

  // ── What's waiting ────────────────────────────────────────────────────────

  async items(
    user: User,
    storeId: string,
    rule: RuleKey,
    person?: string | null,
  ) {
    await this.assertRule(user, storeId, rule);
    const setting = await this.settings.get(storeId, rule);
    const items = await this.queue.list(
      storeId,
      rule,
      setting,
      this.scope(user, person),
    );
    return items
      .filter((i) => waitsForPerson(i, setting))
      .map((i) => ({
        id: i.subjectId,
        step: i.step,
        name: i.name,
        item: i.item,
        amountMinor: i.amountMinor,
        currency: i.currency,
        since: i.since,
        dealId: i.dealId,
        owner: i.ownerId ? { id: i.ownerId, name: i.ownerName ?? '' } : null,
        customerId: i.customerId,
        email: i.email,
        phone: i.phone,
        channel: channelFor(i, setting),
        failed: i.failed,
        lines: rule === 'stock' ? i.data.lines : undefined,
      }));
  }

  /** One item opened: what it saw, and the message ready to send. */
  async open(
    user: User,
    storeId: string,
    rule: RuleKey,
    id: string,
    channel?: 'whatsapp' | 'email',
  ) {
    const { item, setting, store } = await this.find(user, storeId, rule, id);
    const via = channel ?? channelFor(item, setting);
    const trail = trailFor(item, via);
    if (rule === 'quiet' || rule === 'orders') {
      return { trail, channel: null, message: null, ai: false };
    }
    const draft = await this.sender.draft(
      item,
      setting,
      via ?? 'whatsapp',
      store,
      { id: user.id, name: user.firstName },
    );
    return { trail, channel: via, ...draft };
  }

  private async find(user: User, storeId: string, rule: RuleKey, id: string) {
    await this.assertRule(user, storeId, rule);
    const [setting, store] = await Promise.all([
      this.settings.get(storeId, rule),
      this.sender.store(user.companyId, storeId),
    ]);
    const items = await this.queue.list(
      storeId,
      rule,
      setting,
      this.scope(user),
    );
    const item = items.find((i) => i.subjectId === id);
    if (!item) {
      throw new BadRequestException(
        'This one has been dealt with since you opened it',
      );
    }
    return { item, setting, store };
  }

  // ── Doing it ──────────────────────────────────────────────────────────────

  async act(user: User, rule: RuleKey, input: ActInput, ip?: string) {
    await this.assertRule(user, input.storeId, rule);
    if (!ACTIONS[rule]?.includes(input.action)) {
      throw new BadRequestException("That can't be done here");
    }
    this.assertMay(user, rule, input.action);
    if (input.message !== undefined && !input.message.trim()) {
      throw new BadRequestException('Write the message first');
    }

    const [setting, store] = await Promise.all([
      this.settings.get(input.storeId, rule),
      this.sender.store(user.companyId, input.storeId),
    ]);
    const live = await this.queue.list(
      input.storeId,
      rule,
      setting,
      this.scope(user),
    );
    const byId = new Map(live.map((i) => [i.subjectId, i]));

    const done: { id: string; actionId: string | null }[] = [];
    const failed: Failed[] = [];
    let outOfCredits = false;
    for (const wanted of input.items) {
      const item = byId.get(wanted.id);
      const fail = (message: string) =>
        failed.push({ id: wanted.id, name: item?.name ?? '', message });
      if (!item || item.step !== wanted.step) {
        fail('This one has been dealt with since you opened it');
        continue;
      }
      if (outOfCredits) {
        fail("You're out of email credits");
        continue;
      }
      try {
        const actionId = await this.actOn(
          user,
          item,
          setting,
          store,
          input.action,
          input.items.length === 1 ? input.message?.trim() : undefined,
          ip,
        );
        done.push({ id: item.subjectId, actionId });
      } catch (err) {
        if (err instanceof OutOfCredits) outOfCredits = true;
        if (!(err instanceof HttpException)) {
          this.logger.error(`${rule} ${input.action} failed`, err as Error);
        }
        fail(
          err instanceof HttpException
            ? err.message
            : 'Something went wrong with this one',
        );
      }
    }
    if (done.length) await this.cache.bumpCompanyVersion(user.companyId);
    return { done, failed };
  }

  private assertMay(user: User, rule: RuleKey, action: ActInput['action']) {
    const needs =
      action === 'mark_sent'
        ? 'orders.update'
        : RULES[rule].crm
          ? 'deals.update'
          : null;
    if (needs && !user.permissions.includes(needs)) {
      throw new ForbiddenException("Your role can't do this");
    }
  }

  private async actOn(
    user: User,
    item: QueueItem,
    setting: RuleSetting,
    store: StoreContext,
    action: ActInput['action'],
    message: string | undefined,
    ip?: string,
  ): Promise<string | null> {
    const taken = () =>
      new BadRequestException('Someone else has just dealt with this one');
    switch (action) {
      case 'email': {
        if (!item.email) {
          throw new BadRequestException('There’s no email address for them');
        }
        const res = await this.sender.sendEmail(
          item,
          store,
          // Several at once go out as the store's template: what AI wrote
          // is only for a message somebody has read.
          message ??
            this.sender.compose(item, setting, 'email', store, user.firstName),
          user.id,
          user.id,
        );
        if (res === 'taken') throw taken();
        if (res === 'no_credits') throw new OutOfCredits();
        if (res === 'failed') {
          throw new BadRequestException(
            'The email didn’t go. Check their address and try again',
          );
        }
        return null;
      }
      case 'sent': {
        const id = await this.sender.sentByHand(
          item,
          store,
          message ?? null,
          user.id,
        );
        if (!id) throw taken();
        return id;
      }
      case 'skip':
      case 'keep': {
        const id = await this.sender.claim(item, store, {
          status: 'skipped',
          userId: user.id,
        });
        if (!id) throw taken();
        return id;
      }
      case 'close': {
        await this.close(user, item, ip);
        return this.sender.claim(item, store, {
          status: 'done',
          userId: user.id,
        });
      }
      case 'mark_sent': {
        try {
          await this.orders.fulfillOrder(
            user.companyId,
            item.subjectId,
            user,
            ip ?? '',
          );
        } catch (err) {
          if (
            err instanceof HttpException &&
            /insufficient/i.test(err.message)
          ) {
            throw new BadRequestException(
              'There isn’t enough stock where it ships from',
            );
          }
          throw err;
        }
        return this.sender.claim(item, store, {
          status: 'done',
          userId: user.id,
        });
      }
    }
  }

  private async close(user: User, item: QueueItem, ip?: string) {
    const deal = await this.access.getVisibleDeal(user, item.subjectId);
    const lost = await this.moves.lostStage(this.db, deal.pipelineId);
    if (!lost) {
      throw new BadRequestException('This pipeline has no Lost stage');
    }
    await this.moves.move(
      user,
      deal.id,
      { stageId: lost.id, version: deal.version, lostReason: 'no_response' },
      user,
      ip,
    );
  }

  /** Puts skipped items back. Only what this person skipped. */
  async undoSkip(user: User, storeId: string, ids: string[]) {
    await this.visible(user, storeId);
    const rows = await this.db
      .delete(automationActions)
      .where(
        and(
          eq(automationActions.storeId, storeId),
          inArray(automationActions.id, ids),
          eq(automationActions.status, 'skipped'),
          eq(automationActions.byUserId, user.id),
        ),
      )
      .returning({ id: automationActions.id })
      .execute();
    if (rows.length) await this.cache.bumpCompanyVersion(user.companyId);
    return { undone: rows.length };
  }

  // ── Sharing work out ──────────────────────────────────────────────────────

  private assertMayShare(user: User) {
    if (
      !this.access.canReadAll(user) ||
      !user.permissions.includes('deals.update')
    ) {
      throw new ForbiddenException('Only managers can share work out');
    }
  }

  async shareOut(
    user: User,
    rule: RuleKey,
    input: { storeId: string; people: string[] },
    ip?: string,
  ) {
    await this.assertRule(user, input.storeId, rule);
    this.assertMayShare(user);
    if (!RULES[rule].crm) {
      throw new BadRequestException("These don't belong to anyone");
    }
    const able = new Set(
      (await this.team(user, input.storeId)).map((p) => p.id),
    );
    if (input.people.some((id) => !able.has(id))) {
      throw new BadRequestException("Someone here can't work on these deals");
    }

    const setting = await this.settings.get(input.storeId, rule);
    const items = (
      await this.queue.list(input.storeId, rule, setting, { userId: null })
    ).filter((i) => i.dealId && waitsForPerson(i, setting));
    // One person's several quotes can sit on one deal: it moves once.
    const byDeal = new Map(
      items.map((i) => [i.dealId!, { id: i.dealId!, ownerId: i.ownerId }]),
    );
    const plan = shareEvenly([...byDeal.values()], input.people);
    const result = await this.reassign(
      user,
      plan.map((m) => ({
        dealId: m.id,
        from: byDeal.get(m.id)!.ownerId,
        to: m.to,
      })),
      ip,
    );
    for (const to of new Set(result.moved.map((m) => m.to))) {
      await this.notifier.handedOver(
        user,
        result.moved.filter((m) => m.to === to).map((m) => m.dealId),
        to,
      );
    }
    return result;
  }

  /** Gives deals back to who had them, where nobody has moved them on. */
  async undoShareOut(
    user: User,
    input: { storeId: string; moved: Moved[] },
    ip?: string,
  ) {
    await this.visible(user, input.storeId);
    this.assertMayShare(user);
    return this.reassign(
      user,
      input.moved.map((m) => ({ dealId: m.dealId, from: m.to, to: m.from })),
      ip,
    );
  }

  private async reassign(
    user: User,
    plan: { dealId: string; from: string | null; to: string | null }[],
    ip?: string,
  ) {
    const moved: Moved[] = [];
    let failed = 0;
    for (const p of plan) {
      try {
        const deal = await this.access.getVisibleDeal(user, p.dealId);
        if (deal.ownerUserId !== p.from) {
          failed++;
          continue;
        }
        await this.deals.applyUpdate(
          user,
          deal.id,
          { version: deal.version, ownerUserId: p.to },
          user,
          ip,
        );
        moved.push({ dealId: deal.id, from: p.from, to: p.to as string });
      } catch (err) {
        if (!(err instanceof HttpException)) {
          this.logger.error('Sharing out a deal failed', err as Error);
        }
        failed++;
      }
    }
    if (moved.length) await this.cache.bumpCompanyVersion(user.companyId);
    return { moved, failed };
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  async save(
    user: User,
    storeId: string,
    rule: RuleKey,
    patch: { mode?: RuleMode; config?: RuleConfig },
  ): Promise<RuleSetting> {
    await this.assertRule(user, storeId, rule);
    if (!this.canManage(user)) {
      throw new ForbiddenException('Only managers can change automations');
    }
    const problem = settingProblem(rule, patch);
    if (problem) throw new BadRequestException(problem);

    let saved: RuleSetting;
    if (rule === 'review') {
      const on = patch.mode === 'auto';
      if (
        on &&
        !(await this.companySettings.isPluginOnForStore(
          user.companyId,
          'reviews',
          storeId,
        ))
      ) {
        throw new BadRequestException(
          'Turn on Reviews in Plugins first, so customers have somewhere to leave one',
        );
      }
      await this.reviews.setRequestEmails(user.companyId, on);
      saved = { mode: on ? 'auto' : 'off', config: {} };
    } else if (rule === 'cart') {
      const on = patch.mode === 'auto';
      await this.companySettings.setPlugin(
        user.companyId,
        'abandoned_carts',
        on,
      );
      saved = { mode: on ? 'auto' : 'off', config: {} };
    } else {
      if (rule === 'deals') await this.assertPeople(user, storeId, patch);
      saved = await this.settings.save({
        companyId: user.companyId,
        storeId,
        rule,
        userId: user.id,
        ...patch,
      });
    }
    await this.cache.bumpCompanyVersion(user.companyId);
    return saved;
  }

  private async assertPeople(
    user: User,
    storeId: string,
    patch: { config?: RuleConfig },
  ) {
    const people = patch.config?.people as string[] | undefined;
    if (!people?.length) return;
    const able = new Set((await this.team(user, storeId)).map((p) => p.id));
    if (people.some((id) => !able.has(id))) {
      throw new BadRequestException(
        "Someone here can't work on deals in this store",
      );
    }
  }

  /**
   * What a setting would do the moment it's saved: how many customers it
   * would email or deals it would close by itself, so nobody switches it
   * on without knowing.
   */
  async preview(
    user: User,
    storeId: string,
    rule: RuleKey,
    patch: { mode?: RuleMode; config?: RuleConfig },
  ) {
    await this.assertRule(user, storeId, rule);
    const change = { mode: patch.mode, config: patch.config };
    const problem = settingProblem(rule, change);
    if (problem) throw new BadRequestException(problem);
    const current = await this.settings.get(storeId, rule);
    const setting = resolveSetting(rule, {
      mode: change.mode ?? current.mode,
      config: { ...current.config, ...(change.config ?? {}) },
    });
    const items = await this.queue.list(storeId, rule, setting);
    const byItself = items.filter((i) => goesByItself(i, setting)).length;
    return {
      byItself,
      waiting: items.filter((i) => waitsForPerson(i, setting)).length,
      credits: rule === 'quiet' ? 0 : byItself * EMAIL_CREDIT_COST,
    };
  }
}

class OutOfCredits extends BadRequestException {
  constructor() {
    super("You're out of email credits. Top up in Billing to send this");
  }
}
