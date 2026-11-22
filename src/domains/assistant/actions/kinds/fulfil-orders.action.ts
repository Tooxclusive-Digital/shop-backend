import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { OrderDispatchService } from 'src/domains/commerce/orders/order-dispatch.service';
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
// The order page's Fulfil and Request Dispatch show for these.
const READY = ['paid', 'lay_buy'];

type Step = 'fulfil' | 'dispatch';
type FulfilParams = {
  changes: {
    orderId: string;
    orderNumber: string;
    storeId: string;
    before: string;
    step: Step;
  }[];
};

/**
 * Paid (or lay-buy) orders on their way: fulfilled straight from the
 * order's location where that's allowed and the stock is there, else, on
 * Enterprise, sent to the warehouse to pack (a dispatch request), the
 * order page's own choice (getFulfilmentOptions). Runs through
 * OrdersService.fulfillOrder or OrderDispatchService.requestDispatch.
 * Not undone here: a fulfilled order is reversed with a return.
 */
@Injectable()
export class FulfilOrdersAction implements ActionKind {
  readonly kind = 'fulfil_orders';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_fulfil_orders;
  readonly undoable = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly orders: OrdersService,
    private readonly dispatch: OrderDispatchService,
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

    const changes: (FulfilParams['changes'][number] & { label: string })[] = [];
    const problems: string[] = [];
    for (const o of found) {
      if (!(await canActOnOrder(this.locationAccess, scope, o))) {
        problems.push(
          `${o.orderNumber} is at a location this person doesn't work at`,
        );
        continue;
      }
      if (o.status === 'awaiting_dispatch') {
        problems.push(`${o.orderNumber} is already with the warehouse`);
        continue;
      }
      if (!READY.includes(o.status)) {
        problems.push(
          `${o.orderNumber} is ${statusLabel(o.status)}${o.status === 'pending_payment' || o.status === 'pending_whatsapp' ? ', not paid yet' : ''}`,
        );
        continue;
      }
      // The order page's own choice. Without dispatch (every plan but
      // Enterprise) it always offers Fulfil and lets the fulfilment check
      // the stock, so this does too: a pre-check here refused an order the
      // page then fulfilled (Tyler, 2026-11-21). Enterprise fulfils
      // directly only where its store allows it and the stock is at the
      // origin, otherwise it goes to the warehouse.
      const opts = await this.orders.getFulfilmentOptions(
        scope.companyId,
        o.id,
      );
      const step: Step =
        !opts.usesDispatch || (opts.directAllowed && opts.stockAtOrigin)
          ? 'fulfil'
          : 'dispatch';
      changes.push({
        orderId: o.id,
        orderNumber: o.orderNumber,
        storeId: o.storeId,
        before: o.status,
        step,
        label: orderLabel(o),
      });
    }

    if (!changes.length) {
      return {
        error: `None of those can go out: ${problems.join('; ')}.`,
      };
    }

    const dispatching = changes.filter((c) => c.step === 'dispatch').length;
    const fulfilling = changes.length - dispatching;
    const title =
      changes.length === 1
        ? changes[0].step === 'fulfil'
          ? `Fulfil ${changes[0].orderNumber}`
          : `Send ${changes[0].orderNumber} to the warehouse`
        : dispatching && fulfilling
          ? `Send out ${changes.length} orders`
          : dispatching
            ? `Send ${changes.length} orders to the warehouse`
            : `Fulfil ${changes.length} orders`;

    const warnings: string[] = [];
    if (fulfilling) {
      warnings.push(
        'Fulfilling takes the stock out at each order’s location. It can’t be undone here: a return on the order page reverses it.',
      );
    }
    if (dispatching) {
      warnings.push(
        'The warehouse is told to pack and send these. The request can be cancelled on the order page until they confirm it.',
      );
    }
    if (problems.length) warnings.push(`Left out: ${problems.join('; ')}.`);

    return {
      title,
      params: {
        changes: changes.map(({ label: _label, ...c }) => c),
      } satisfies FulfilParams,
      preview: {
        summary: `${changes.length} ${changes.length === 1 ? 'order' : 'orders'}`,
        rows: changes.map((c) => ({
          label: c.label,
          before: statusLabel(c.before),
          after: c.step === 'fulfil' ? 'Fulfilled' : 'Awaiting dispatch',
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
    const p = params as FulfilParams;
    const { found } = await findOrders(
      this.db,
      scope,
      p.changes.map((c) => c.orderId),
    );
    const now = new Map(found.map((o) => [o.id, o]));
    const moved = p.changes.filter(
      (c) => now.get(c.orderId)?.status !== c.before,
    );
    if (moved.length) {
      throw new ActionRefused(
        `${moved.map((m) => m.orderNumber).join(', ')} changed since this card was made, so nothing was sent out. Ask again for a fresh card.`,
      );
    }
    for (const c of p.changes) {
      const o = now.get(c.orderId)!;
      if (
        !(await canActOnOrder(
          this.locationAccess,
          { userId: actor.user.id, permissions: actor.user.permissions },
          o,
        ))
      ) {
        throw new ActionRefused(
          `${c.orderNumber} is at a location you don't work at.`,
        );
      }
    }

    // One at a time: an order that can't go stops the rest, and the card
    // says which went.
    const done: string[] = [];
    for (const c of p.changes) {
      try {
        if (c.step === 'fulfil') {
          await this.orders.fulfillOrder(
            scope.companyId,
            c.orderId,
            actor.user,
            actor.ip,
          );
        } else {
          await this.dispatch.requestDispatch(
            scope.companyId,
            c.storeId,
            c.orderId,
            { id: actor.user.id, ip: actor.ip },
            'Requested via AI Assistant',
          );
        }
        done.push(c.orderNumber);
      } catch (err) {
        const why = err instanceof Error ? err.message : 'it failed';
        if (!done.length) {
          throw new ActionRefused(`${c.orderNumber} couldn't go out: ${why}`);
        }
        // Some went: the card is done, and says what didn't.
        return {
          done,
          notice: `${done.join(', ')} went out; ${c.orderNumber} didn't (${why}), so the rest were left.`,
        };
      }
    }
    return { done };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused(
      'Sending orders out can’t be undone here: use a return, or cancel the dispatch request, on the order page.',
    );
  }
}
