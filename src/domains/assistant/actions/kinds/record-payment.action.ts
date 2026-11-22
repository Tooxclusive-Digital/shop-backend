import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  money,
  numberArg,
} from '../action.types';
import {
  canActOnOrder,
  findOrders,
  orderLabel,
  ordersRefError,
  owedMinor,
  statusLabel,
} from './orders-shared';

const METHODS = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  card_manual: 'Card',
  other: 'Other',
} as const;
type Method = keyof typeof METHODS;

// The statuses the order page's Record Payment shows for, when the order
// has no open invoice (payment.service's recordOrderPayment allows these).
const AWAITING = ['pending_payment', 'pending_whatsapp', 'draft'];

type PaymentParams = {
  orderId: string;
  orderNumber: string;
  amountMinor: number;
  currency: string;
  method: Method;
  reference: string | null;
  owedBeforeMinor: number;
};

/**
 * A payment received for an order: a bank transfer, cash, a card on the
 * merchant's own machine. Runs through OrdersService.recordPayment, the
 * order page's Record Payment: against the order's invoice when it has an
 * open one (issued first if still a draft), otherwise against the order.
 * Paid in full, the order moves to Paid. A recorded payment isn't undone
 * here: it's reversed with a refund on the order page.
 */
@Injectable()
export class RecordPaymentAction implements ActionKind {
  readonly kind = 'record_payment';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_record_payment;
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
    const ref = args.order ?? args.orderId;
    if (!ref) return { error: 'Which order? Pass order: its number or id.' };
    const { found, missing } = await findOrders(this.db, scope, [ref]);
    if (missing.length || !found.length)
      return { error: ordersRefError(missing) };
    const order = found[0];
    if (!(await canActOnOrder(this.locationAccess, scope, order))) {
      return {
        error: `${order.orderNumber} is at a location this person doesn't work at, so they can't record its payment.`,
      };
    }

    const method = args.method as Method;
    if (!(method in METHODS)) {
      return {
        error:
          "How was it paid? method: bank_transfer, cash, card_manual (their own card machine) or other. Ask if they haven't said.",
      };
    }
    const amount = numberArg(args.amount);
    const { owedMinor: owed, viaInvoice } = await owedMinor(
      this.db,
      scope.companyId,
      order,
    );
    if (!viaInvoice && !AWAITING.includes(order.status)) {
      return {
        error: `${order.orderNumber} isn't waiting for payment (it's ${statusLabel(order.status)}).`,
      };
    }
    if (owed <= 0) {
      return { error: `${order.orderNumber} is already paid in full.` };
    }
    // "They've paid" with no figure means the whole balance.
    const amountMinor = amount === undefined ? owed : Math.round(amount * 100);
    if (!(amountMinor > 0)) return { error: 'The amount must be above zero.' };
    if (amountMinor > owed) {
      return {
        error: `That's more than ${order.orderNumber} owes (${money(owed / 100, order.currency)}). Ask for the right amount.`,
      };
    }
    const reference =
      typeof args.reference === 'string' && args.reference.trim()
        ? args.reference.trim().slice(0, 120)
        : null;

    const left = owed - amountMinor;
    const rows = [
      {
        label: orderLabel(order),
        before: `Owes ${money(owed / 100, order.currency)}`,
        after: left
          ? `Owes ${money(left / 100, order.currency)}`
          : 'Paid in full',
        href: `/sales/orders/${order.id}`,
      },
      {
        label: 'Payment',
        before: '—',
        after: `${money(amountMinor / 100, order.currency)} · ${METHODS[method]}${reference ? ` · ${reference}` : ''}`,
      },
    ];
    const warnings = [
      'A payment can’t be undone here: if it’s wrong, refund it on the order page.',
    ];
    if (!left && order.status !== 'paid') {
      warnings.unshift(`${order.orderNumber} becomes Paid.`);
    }

    return {
      title: `Record ${money(amountMinor / 100, order.currency)} for ${order.orderNumber}`,
      params: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        amountMinor,
        currency: order.currency,
        method,
        reference,
        owedBeforeMinor: owed,
      } satisfies PaymentParams,
      preview: {
        summary: left ? 'Part payment' : 'Pays the order in full',
        rows,
        warnings,
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as PaymentParams;
    const { found } = await findOrders(this.db, scope, [p.orderId]);
    const order = found[0];
    if (!order) throw new ActionRefused(`${p.orderNumber} no longer exists.`);
    if (
      !(await canActOnOrder(
        this.locationAccess,
        { userId: actor.user.id, permissions: actor.user.permissions },
        order,
      ))
    ) {
      throw new ActionRefused(
        `${p.orderNumber} is at a location you don't work at.`,
      );
    }
    // Paid or changed since the card: then it isn't this card's to pay.
    const { owedMinor: owed } = await owedMinor(
      this.db,
      scope.companyId,
      order,
    );
    if (owed !== p.owedBeforeMinor) {
      throw new ActionRefused(
        `What ${p.orderNumber} owes changed since this card was made, so nothing was recorded. Ask again for a fresh card.`,
      );
    }
    await this.orders.recordPayment(
      scope.companyId,
      p.orderId,
      {
        amount: p.amountMinor / 100,
        method: p.method,
        ...(p.reference ? { reference: p.reference } : {}),
        note: 'Recorded via AI Assistant',
      },
      actor.user.id,
    );
    return { orderId: p.orderId };
  }

  undo(): Promise<Record<string, unknown>> {
    throw new ActionRefused(
      'A payment can’t be undone here: refund it on the order page.',
    );
  }
}
