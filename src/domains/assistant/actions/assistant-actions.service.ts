import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { assistantActions } from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import type { User } from 'src/domains/iam/types/user.type';
import {
  ACTION_KIND_BY_TOOL,
  ACTION_TTL_MS,
  ActionActor,
  ActionCard,
  ActionKind,
  ActionPreview,
  ActionRefused,
  ActionStatus,
  MAX_ACTIONS_PER_TURN,
  UNDO_WINDOW_MS,
} from './action.types';
import { PriceChangeAction } from './kinds/price-change.action';
import { StockAdjustmentAction } from './kinds/stock-adjustment.action';
import { ProductCopyAction } from './kinds/product-copy.action';
import { ProductStatusAction } from './kinds/product-status.action';
import { ProductCategoriesAction } from './kinds/product-categories.action';
import { MainPhotoAction } from './kinds/main-photo.action';
import { AddVariantAction } from './kinds/add-variant.action';
import { CreateProductAction } from './kinds/create-product.action';
import { RecordPaymentAction } from './kinds/record-payment.action';
import { FulfilOrdersAction } from './kinds/fulfil-orders.action';
import { CancelOrdersAction } from './kinds/cancel-orders.action';
import {
  CreateCustomerAction,
  UpdateCustomerAction,
} from './kinds/customers.action';
import { CreateOrderAction } from './kinds/create-order.action';
import { ConvertQuoteAction, CreateQuoteAction } from './kinds/quotes.action';
import { EditOrderAction } from './kinds/edit-order.action';
import { OrderDeliveryAction } from './kinds/order-delivery.action';
import { EditQuoteAction, SendQuoteAction } from './kinds/quote-edits.action';

type ActionRow = typeof assistantActions.$inferSelect;

// Refusals written for the merchant: ours, and the services' own 4xx
// errors ("Insufficient stock…"), which the admin pages show as they are.
function isRefusal(err: unknown): err is Error {
  return (
    err instanceof ActionRefused ||
    (err instanceof HttpException && err.getStatus() < 500)
  );
}

// What the model reads back once a card is made. It must not say the
// change is done: the merchant hasn't pressed Confirm.
const PROPOSED_NOTE =
  'Shown to the merchant as a card under your reply, with Confirm and Cancel. NOTHING has changed yet. In one or two sentences say what the card will do and ask them to check it and press Confirm. Never say it is done, saved or updated.';

/**
 * Changes the AI Assistant proposes and the merchant confirms
 * (workspace/docs/assistant-actions/plan.md, phase 2).
 *
 * - propose(): a tool call. The kind checks the rows and works out before →
 *   after, writing nothing; the card is saved as pending for 10 minutes.
 * - confirm(): the merchant's button. Checked again (theirs, pending, in
 *   time, their role still allows it), claimed once, then run through the
 *   service the admin page uses. Recorded in the audit log as theirs, "via
 *   AI Assistant".
 * - undo(): for 5 minutes, puts back the before-values the card saved.
 */
@Injectable()
export class AssistantActionsService {
  private readonly logger = new Logger(AssistantActionsService.name);
  private readonly kinds: Map<string, ActionKind>;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly audit: AuditLogService,
    priceChange: PriceChangeAction,
    stockAdjustment: StockAdjustmentAction,
    productCopy: ProductCopyAction,
    productStatus: ProductStatusAction,
    productCategories: ProductCategoriesAction,
    mainPhoto: MainPhotoAction,
    addVariant: AddVariantAction,
    createProduct: CreateProductAction,
    recordPayment: RecordPaymentAction,
    fulfilOrders: FulfilOrdersAction,
    cancelOrders: CancelOrdersAction,
    createCustomer: CreateCustomerAction,
    updateCustomer: UpdateCustomerAction,
    createOrder: CreateOrderAction,
    createQuote: CreateQuoteAction,
    convertQuote: ConvertQuoteAction,
    editOrder: EditOrderAction,
    orderDelivery: OrderDeliveryAction,
    editQuote: EditQuoteAction,
    sendQuote: SendQuoteAction,
  ) {
    this.kinds = new Map(
      [
        priceChange,
        stockAdjustment,
        productCopy,
        productStatus,
        productCategories,
        mainPhoto,
        addVariant,
        createProduct,
        recordPayment,
        fulfilOrders,
        cancelOrders,
        createCustomer,
        updateCustomer,
        createOrder,
        createQuote,
        convertQuote,
        editOrder,
        orderDelivery,
        editQuote,
        sendQuote,
      ].map((k) => [k.kind, k]),
    );
  }

  handles(toolName: string): boolean {
    return toolName in ACTION_KIND_BY_TOOL;
  }

  /** A tool call: prepares the change and saves it as a pending card. */
  async propose(
    toolName: string,
    args: Record<string, unknown>,
    scope: {
      companyId: string;
      storeId: string;
      userId?: string;
      permissions?: string[];
      turnId?: string;
    },
  ): Promise<unknown> {
    const kind = this.kinds.get(ACTION_KIND_BY_TOOL[toolName]);
    if (!kind) return { error: `Unknown tool: ${toolName}` };
    // Cards are shown in the web admin only; the turn there carries its id.
    if (!scope.userId || !scope.turnId || !scope.permissions) {
      return {
        error:
          'Changes can only be prepared in the AI Assistant in the web admin. Tell the merchant how to do it themselves instead.',
      };
    }
    if (!kind.permissions.every((p) => scope.permissions!.includes(p))) {
      return { error: "This person's role can't make this change." };
    }

    const already = await this.db
      .select({ id: assistantActions.id })
      .from(assistantActions)
      .where(eq(assistantActions.turnId, scope.turnId))
      .execute();
    if (already.length >= MAX_ACTIONS_PER_TURN) {
      return {
        error: `At most ${MAX_ACTIONS_PER_TURN} changes per message. Do these first, then the rest.`,
      };
    }

    let prepared;
    try {
      prepared = await kind.prepare(args, {
        companyId: scope.companyId,
        storeId: scope.storeId,
        userId: scope.userId,
        permissions: scope.permissions,
        turnId: scope.turnId,
      });
    } catch (err) {
      this.logger.warn(
        `Preparing ${kind.kind} failed: ${err instanceof Error ? err.message : err}`,
      );
      return { error: 'That change could not be prepared. Try again.' };
    }
    if ('error' in prepared) return prepared;

    const [row] = await this.db
      .insert(assistantActions)
      .values({
        companyId: scope.companyId,
        storeId: scope.storeId,
        userId: scope.userId,
        turnId: scope.turnId,
        kind: kind.kind,
        title: prepared.title,
        params: prepared.params,
        preview: prepared.preview,
        expiresAt: new Date(Date.now() + ACTION_TTL_MS),
      })
      .returning()
      .execute();

    const { rows, warnings, summary } = prepared.preview;
    return {
      proposed: true,
      actionId: row.id,
      title: prepared.title,
      summary,
      changes: rows
        .slice(0, 10)
        .map((r) => `${r.label}: ${r.before} → ${r.after}`),
      ...(rows.length > 10 ? { moreRows: rows.length - 10 } : {}),
      warnings,
      // The records' own pages, for links in the reply.
      links: rows
        .filter((r) => r.href)
        .slice(0, 10)
        .map((r) => ({ label: r.label, link: r.href })),
      note: PROPOSED_NOTE,
    };
  }

  /**
   * Once a turn is saved: files its cards under the turn's log and returns
   * them for the reply. Only the asking person's, in their company.
   */
  async attachToLog(
    turnId: string,
    companyId: string,
    userId: string,
    logId: string | null,
  ): Promise<ActionCard[]> {
    const rows = await this.db
      .select()
      .from(assistantActions)
      .where(
        and(
          eq(assistantActions.turnId, turnId),
          eq(assistantActions.companyId, companyId),
          eq(assistantActions.userId, userId),
        ),
      )
      .orderBy(assistantActions.createdAt)
      .execute();
    if (rows.length && logId) {
      await this.db
        .update(assistantActions)
        .set({ assistantLogId: logId })
        .where(eq(assistantActions.turnId, turnId))
        .execute();
    }
    return rows.map((r) => this.toCard(r));
  }

  /** The cards under each of a chat's replies, by log id. */
  async cardsForLogs(logIds: string[]): Promise<Map<string, ActionCard[]>> {
    const byLog = new Map<string, ActionCard[]>();
    if (!logIds.length) return byLog;
    const rows = await this.db
      .select()
      .from(assistantActions)
      .where(inArray(assistantActions.assistantLogId, logIds))
      .orderBy(assistantActions.createdAt)
      .execute();
    for (const r of rows) {
      const list = byLog.get(r.assistantLogId!) ?? [];
      list.push(this.toCard(r));
      byLog.set(r.assistantLogId!, list);
    }
    return byLog;
  }

  async get(id: string, user: User): Promise<ActionCard> {
    return this.toCard(await this.own(id, user));
  }

  async confirm(id: string, actor: ActionActor): Promise<ActionCard> {
    const row = await this.own(id, actor.user);
    if (row.status !== 'pending') return this.toCard(row);
    if (row.expiresAt.getTime() <= Date.now()) {
      return this.toCard(await this.setStatus(row.id, 'pending', 'expired'));
    }

    const kind = this.kindOf(row);
    // The role may have changed since the card was made.
    if (!kind.permissions.every((p) => actor.user.permissions.includes(p))) {
      throw new ForbiddenException("Your role can't make this change.");
    }

    // Claimed once: a double click, or two tabs, can't run it twice.
    const claimed = await this.claim(row.id, 'pending', 'running');
    if (!claimed) return this.toCard(await this.own(id, actor.user));

    try {
      const result = await kind.apply(
        row.params as Record<string, unknown>,
        { companyId: row.companyId, storeId: row.storeId },
        actor,
      );
      const now = new Date();
      const [done] = await this.db
        .update(assistantActions)
        .set({
          status: 'confirmed',
          result,
          // Done in part (a batch that stopped): what didn't happen.
          error: typeof result.notice === 'string' ? result.notice : null,
          confirmedAt: now,
          undoUntil: kind.undoable
            ? new Date(now.getTime() + UNDO_WINDOW_MS)
            : null,
          updatedAt: now,
        })
        .where(eq(assistantActions.id, row.id))
        .returning()
        .execute();
      await this.record(row, kind, actor, `${row.title}, via AI Assistant`);
      return this.toCard(done);
    } catch (err) {
      return this.toCard(await this.fail(row.id, err));
    }
  }

  async cancel(id: string, user: User): Promise<ActionCard> {
    const row = await this.own(id, user);
    if (row.status !== 'pending') return this.toCard(row);
    const [done] = await this.db
      .update(assistantActions)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(assistantActions.id, row.id),
          eq(assistantActions.status, 'pending'),
        ),
      )
      .returning()
      .execute();
    return this.toCard(done ?? (await this.own(id, user)));
  }

  async undo(id: string, actor: ActionActor): Promise<ActionCard> {
    const row = await this.own(id, actor.user);
    if (
      row.status !== 'confirmed' ||
      !row.undoUntil ||
      row.undoUntil.getTime() <= Date.now()
    ) {
      return this.toCard(row);
    }
    const kind = this.kindOf(row);
    if (!kind.permissions.every((p) => actor.user.permissions.includes(p))) {
      throw new ForbiddenException("Your role can't make this change.");
    }

    const claimed = await this.claim(row.id, 'confirmed', 'undoing');
    if (!claimed) return this.toCard(await this.own(id, actor.user));

    try {
      const undone = await kind.undo(
        row.params as Record<string, unknown>,
        (row.result ?? {}) as Record<string, unknown>,
        { companyId: row.companyId, storeId: row.storeId },
        actor,
      );
      const skipped = Number(undone.skipped ?? 0);
      const [done] = await this.db
        .update(assistantActions)
        .set({
          status: 'undone',
          undoneAt: new Date(),
          // Rows changed again since were left alone: say so on the card.
          error: skipped
            ? `${skipped === 1 ? '1 row was' : `${skipped} rows were`} changed again since, so left as they are.`
            : null,
          result: { ...((row.result ?? {}) as object), undo: undone },
          updatedAt: new Date(),
        })
        .where(eq(assistantActions.id, row.id))
        .returning()
        .execute();
      await this.record(
        row,
        kind,
        actor,
        `Undid: ${row.title}, via AI Assistant`,
      );
      return this.toCard(done);
    } catch (err) {
      // Still confirmed: the change stands, and Undo can be tried again.
      const message = isRefusal(err)
        ? err.message
        : 'Undo failed. Nothing was changed back.';
      if (!isRefusal(err)) {
        this.logger.error(
          `Undo of ${row.kind} ${row.id} failed: ${err instanceof Error ? err.message : err}`,
        );
      }
      const [back] = await this.db
        .update(assistantActions)
        .set({ status: 'confirmed', error: message, updatedAt: new Date() })
        .where(eq(assistantActions.id, row.id))
        .returning()
        .execute();
      return this.toCard(back);
    }
  }

  /** A card as the admin shows it; an old pending one reads as expired. */
  toCard(row: ActionRow): ActionCard {
    const status =
      row.status === 'pending' && row.expiresAt.getTime() <= Date.now()
        ? 'expired'
        : (row.status as ActionStatus);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      status,
      preview: row.preview as ActionPreview,
      error: row.error,
      expiresAt: row.expiresAt.toISOString(),
      undoUntil:
        status === 'confirmed' && row.undoUntil
          ? row.undoUntil.toISOString()
          : null,
    };
  }

  private kindOf(row: ActionRow): ActionKind {
    const kind = this.kinds.get(row.kind);
    if (!kind)
      throw new NotFoundException('This change is no longer supported.');
    return kind;
  }

  // Only the person who asked sees or acts on their cards.
  private async own(id: string, user: User): Promise<ActionRow> {
    const [row] = await this.db
      .select()
      .from(assistantActions)
      .where(
        and(
          eq(assistantActions.id, id),
          eq(assistantActions.companyId, user.companyId),
          eq(assistantActions.userId, user.id),
        ),
      )
      .limit(1)
      .execute();
    if (!row)
      throw new NotFoundException('This change is no longer available.');
    return row;
  }

  private async claim(id: string, from: ActionStatus, to: ActionStatus) {
    const [row] = await this.db
      .update(assistantActions)
      .set({ status: to, updatedAt: new Date() })
      .where(
        and(eq(assistantActions.id, id), eq(assistantActions.status, from)),
      )
      .returning({ id: assistantActions.id })
      .execute();
    return !!row;
  }

  private async setStatus(id: string, from: ActionStatus, to: ActionStatus) {
    const [row] = await this.db
      .update(assistantActions)
      .set({ status: to, updatedAt: new Date() })
      .where(
        and(eq(assistantActions.id, id), eq(assistantActions.status, from)),
      )
      .returning()
      .execute();
    return row;
  }

  private async fail(id: string, err: unknown) {
    const refused = isRefusal(err);
    if (!refused) {
      this.logger.error(
        `Assistant action ${id} failed: ${err instanceof Error ? err.message : err}`,
      );
    }
    const [row] = await this.db
      .update(assistantActions)
      .set({
        status: 'failed',
        error: refused
          ? err.message
          : 'That change could not be made. Nothing was changed.',
        updatedAt: new Date(),
      })
      .where(eq(assistantActions.id, id))
      .returning()
      .execute();
    return row;
  }

  private async record(
    row: ActionRow,
    kind: ActionKind,
    actor: ActionActor,
    details: string,
  ) {
    await this.audit
      .logAction({
        action: 'assistant_action',
        entity: kind.entity,
        entityId: row.id,
        userId: actor.user.id,
        companyId: row.companyId,
        ipAddress: actor.ip,
        details,
        changes: {
          kind: row.kind,
          storeId: row.storeId,
          rows: (row.preview as ActionPreview).rows,
        },
        ...(actor.user.impersonatedBy
          ? { actingAdminUserId: actor.user.impersonatedBy }
          : {}),
      })
      .catch((err) =>
        this.logger.warn(
          `Could not record the assistant action: ${err instanceof Error ? err.message : err}`,
        ),
      );
  }
}
