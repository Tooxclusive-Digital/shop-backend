import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { invoices, payments } from 'src/infrastructure/drizzle/schema';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
} from '../action.types';
import {
  canActOnOrder,
  findOrders,
  orderLabel,
  ordersRefError,
  statusLabel,
} from './orders-shared';

const MAX_ORDERS = 20;
// Unpaid orders only. A paid one is cancelled with a refund, which is the
// order page's "Cancel & Refund", not this card.
const UNPAID = ['pending_payment', 'pending_whatsapp', 'lay_buy'];

type CancelParams = {
  changes: { orderId: string; orderNumber: string; before: string }[];
};

/**
 * Cancels orders nobody has paid anything towards: the order page's Cancel
 * Order, through OrdersService.cancel (any stock held goes back on sale).
 * Never with a refund: an order with money on it is refused here. Not
 * undone here: a cancelled order is made again.
 */
@Injectable()
export class CancelOrdersAction implements ActionKind {
  readonly kind = 'cancel_orders';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_cancel_orders;
  readonly undoable = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly orders: OrdersService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const { found, missing } = await findOrders(this.db, scope, args.orders);
    if (missing.length) return { error: ordersRefError(missing) };
    if (!found.length) {
      return { error: 'Which orders? Pass orders: their numbers or ids.' };
    }
    if (found.length > MAX_ORDERS) {
      return { error: `One card can cover at most ${MAX_ORDERS} orders.` };
    }

    const paid = await this.paidIds(
      scope.companyId,
      found.map((o) => o.id),
    );
    const changes: (CancelParams['changes'][number] & { label: string })[] = [];
    const problems: string[] = [];
    for (const o of found) {
      if (!(await canActOnOrder(this.locationAccess, scope, o))) {
        problems.push(
          `${o.orderNumber} is at a location this person doesn't work at`,
        );
      } else if (
        paid.has(o.id) ||
        o.status === 'paid' ||
        o.status === 'awaiting_dispatch'
      ) {
        problems.push(
          `${o.orderNumber} has money paid on it, so it's cancelled with a refund on the order page ("Cancel & Refund")`,
        );
      } else if (o.status === 'draft') {
        problems.push(
          `${o.orderNumber} is a draft: delete it on the order page`,
        );
      } else if (!UNPAID.includes(o.status)) {
        problems.push(
          `${o.orderNumber} is ${statusLabel(o.status)}, so it can't be cancelled`,
        );
      } else {
        changes.push({
          orderId: o.id,
          orderNumber: o.orderNumber,
          before: o.status,
          label: orderLabel(o),
        });
      }
    }
    if (!changes.length) {
      return {
        error: `None of those can be cancelled here: ${problems.join('; ')}.`,
      };
    }

    const warnings = [
      'Any stock held for these goes back on sale. Cancelling can’t be undone.',
    ];
    if (problems.length) warnings.push(`Left out: ${problems.join('; ')}.`);

    return {
      title:
        changes.length === 1
          ? `Cancel ${changes[0].orderNumber}`
          : `Cancel ${changes.length} orders`,
      params: {
        changes: changes.map(({ label: _label, ...c }) => c),
      } satisfies CancelParams,
      preview: {
        summary: `${changes.length} unpaid ${changes.length === 1 ? 'order' : 'orders'}`,
        rows: changes.map((c) => ({
          label: c.label,
          before: statusLabel(c.before),
          after: 'Cancelled',
          href: `/sales/orders/${c.orderId}`,
        })),
        warnings,
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CancelParams;
    const ids = p.changes.map((c) => c.orderId);
    const { found } = await findOrders(this.db, scope, ids);
    const now = new Map(found.map((o) => [o.id, o]));
    const paid = await this.paidIds(scope.companyId, ids);
    const moved = p.changes.filter(
      (c) => now.get(c.orderId)?.status !== c.before || paid.has(c.orderId),
    );
    if (moved.length) {
      throw new ActionRefused(
        `${moved.map((m) => m.orderNumber).join(', ')} changed since this card was made (a payment, or a new status), so nothing was cancelled. Ask again for a fresh card.`,
      );
    }
    for (const c of p.changes) {
      if (
        !(await canActOnOrder(
          this.locationAccess,
          { userId: actor.user.id, permissions: actor.user.permissions },
          now.get(c.orderId)!,
        ))
      ) {
        throw new ActionRefused(
          `${c.orderNumber} is at a location you don't work at.`,
        );
      }
    }
    const done: string[] = [];
    for (const c of p.changes) {
      try {
        await this.orders.cancel(
          scope.companyId,
          c.orderId,
          actor.user,
          actor.ip,
        );
        done.push(c.orderNumber);
      } catch (err) {
        const why = err instanceof Error ? err.message : 'it failed';
        if (!done.length) {
          throw new ActionRefused(
            `${c.orderNumber} couldn't be cancelled: ${why}`,
          );
        }
        return {
          done,
          notice: `${done.join(', ')} cancelled; ${c.orderNumber} wasn't (${why}), so the rest were left.`,
        };
      }
    }
    return { done };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused('A cancelled order can’t be brought back here.');
  }

  // Orders with any money on them: a payment, or an invoice paid in part.
  private async paidIds(companyId: string, orderIds: string[]) {
    if (!orderIds.length) return new Set<string>();
    const [fromPayments, fromInvoices] = await Promise.all([
      this.db
        .select({ orderId: payments.orderId })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            inArray(payments.orderId, orderIds),
            eq(payments.status, 'succeeded'),
          ),
        )
        .execute(),
      this.db
        .select({ orderId: invoices.orderId })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            inArray(invoices.orderId, orderIds),
            sql`${invoices.paidMinor} > 0`,
          ),
        )
        .execute(),
    ]);
    return new Set(
      [...fromPayments, ...fromInvoices]
        .map((r) => r.orderId)
        .filter((id): id is string => !!id),
    );
  }
}
