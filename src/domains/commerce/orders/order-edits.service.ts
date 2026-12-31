import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  invoices,
  orderEvents,
  orders,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { ManualOrdersService } from './manual-orders.service';
import { STATUSES_KEPT_ON_FULL_PAYMENT } from './order-status-rules';

type Tx = db;

const naira = (minor: number) =>
  `₦${(minor / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export type EditWithinPaidOptions = {
  /** Keep whatever has been paid beyond the new total as the customer's
   * store credit, instead of refusing the edit. */
  keepExtraAsCredit?: boolean;
  /** A paid order may grow: it goes back to awaiting payment for the
   * difference, instead of the edit being refused. */
  acceptOwing?: boolean;
  /** What changed, for the store credit entry's note. Items by default. */
  change?: 'items' | 'discount' | 'shipping' | 'points';
};

/** The store credit entry's kind and note, by what changed. */
export function creditFor(
  change: EditWithinPaidOptions['change'],
  paid: boolean,
) {
  if (change === 'discount') {
    return {
      kind: 'order_reduced' as const,
      note: 'Discount given after payment',
    };
  }
  if (change === 'shipping') {
    return {
      kind: 'order_reduced' as const,
      note: 'Shipping lowered after payment',
    };
  }
  return paid
    ? { kind: 'dropped_item' as const, note: 'Items removed from a paid order' }
    : {
        kind: 'order_reduced' as const,
        note: 'Order reduced below what was paid',
      };
}

/**
 * Edits to an order's items or discount, held to what has been paid
 * (docs/store-credit/plan.md, Phase 1b).
 *
 * The edit, the invoice catching up with it and the check run in one
 * transaction, because the order's new total is only known once its
 * invoice has been redrafted. Then:
 * - the total still covers what was paid: nothing more to do, unless it
 *   is now exactly what was paid on an order that wasn't paid. Then the
 *   order is paid in full, and its invoice is issued again, paid;
 * - it's now below what was paid: refused (ORDER_BELOW_PAID), unless the
 *   person chose to keep the difference as the customer's store credit.
 *   Then the credit is issued, the invoice is issued again and marked paid
 *   at its new total, and the order is paid.
 *
 * This is also how an item comes off a paid order: removing it there is
 * only allowed with keepExtraAsCredit.
 *
 * Discount and shipping changes on a paid order go the same way (Tyler,
 * 2026-12-10): less goes on store credit, never back as money; more is
 * owed.
 *
 * A paid order can also grow (more of an item, or a new one), as long as
 * it hasn't been sent for dispatch. That's refused (ORDER_WILL_OWE) unless
 * the person accepted that it will owe the difference. Then the order goes
 * back to pending payment, and its invoice is issued again keeping what
 * was paid, so the rest is taken with Record Payment as usual (store
 * credit included). Shopify's order editing works the same way.
 */
@Injectable()
export class OrderEditsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly manualOrders: ManualOrdersService,
    private readonly invoiceService: InvoiceService,
    private readonly storeCredit: StoreCreditService,
    private readonly cache: CacheService,
  ) {}

  /**
   * What's been paid toward an order and still counts toward it: its
   * invoice's paid amount, or, with no invoice, its payments less anything
   * already moved to store credit.
   */
  async paidTowardOrderInTx(tx: Tx, companyId: string, orderId: string) {
    const [inv] = await tx
      .select({ paidMinor: invoices.paidMinor })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          ne(invoices.status, 'void'),
        ),
      )
      .orderBy(desc(invoices.createdAt))
      .limit(1)
      .execute();
    if (inv) return Number(inv.paidMinor ?? 0);

    const [{ paid }] = await tx
      .select({
        paid: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'succeeded'),
        ),
      )
      .execute();
    const moved = await this.storeCredit.movedOffOrderInTx(
      tx,
      companyId,
      orderId,
    );
    return Math.max(Number(paid ?? 0) - moved, 0);
  }

  /**
   * Runs `edit` (an item, custom line or discount change, given the
   * transaction) with its invoice sync, then holds the order to what's
   * been paid. See the class comment.
   */
  async editWithinPaid<T>(
    companyId: string,
    orderId: string,
    actor: User,
    edit: (tx: Tx, ctx: { allowPaid: boolean }) => Promise<T>,
    opts: EditWithinPaidOptions = {},
  ): Promise<{ result: T; creditedMinor: number }> {
    const keep = !!opts.keepExtraAsCredit;
    const owe = !!opts.acceptOwing;

    const out = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({
          status: orders.status,
          customerId: orders.customerId,
          currency: orders.currency,
          orderNumber: orders.orderNumber,
          totalMinor: orders.totalMinor,
        })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();
      if (!before) throw new NotFoundException('Order not found');

      const paidBefore = await this.paidTowardOrderInTx(tx, companyId, orderId);
      const [invBefore] = await tx
        .select({ id: invoices.id, status: invoices.status })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.orderId, orderId),
            eq(invoices.type, 'invoice'),
            ne(invoices.status, 'void'),
          ),
        )
        .orderBy(desc(invoices.createdAt))
        .limit(1)
        .execute();
      const invoiceWasOut = !!invBefore && invBefore.status !== 'draft';

      // A paid order may change here, because what follows holds it to
      // what's been paid once the new total is known: lower needs the
      // difference kept as credit, higher needs it accepted that it'll owe.
      // Either refusal rolls the edit back.
      const result = await edit(tx, { allowPaid: true });
      // An invoice with money on it comes back from this re-issued at the
      // new total, whatever is still owed.
      await this.manualOrders.syncInvoiceAfterItems(companyId, orderId, {
        tx,
        actorUserId: actor.id,
      });

      const [after] = await tx
        .select({ totalMinor: orders.totalMinor })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
      const totalMinor = Number(after?.totalMinor ?? 0);
      const extraMinor = paidBefore - totalMinor;

      if (extraMinor < 0 && before.status === 'paid') {
        const owedMinor = -extraMinor;
        if (!owe) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'ORDER_WILL_OWE',
            message: `That takes the order to ${naira(totalMinor)}, above the ${naira(paidBefore)} already paid. It will go back to awaiting payment for the ${naira(owedMinor)} difference.`,
            paidMinor: paidBefore,
            totalMinor,
            owedMinor,
          });
        }
        await this.reopenForPaymentInTx(tx, {
          companyId,
          orderId,
          actor,
          invoiceId: invoiceWasOut ? invBefore.id : null,
          paidMinor: paidBefore,
          totalMinor,
        });
      }

      // An unpaid order whose total came out at exactly what's been paid:
      // a paid order that grew and then had something taken back off (an
      // item swapped for another), or a part-paid order cut down to its
      // payments. It's paid in full now. Without this it stayed pending
      // payment with nothing left to pay.
      const settledByEdit =
        extraMinor === 0 &&
        paidBefore > 0 &&
        before.status !== 'paid' &&
        !(STATUSES_KEPT_ON_FULL_PAYMENT as readonly string[]).includes(
          before.status,
        );

      // A paid order whose total came out the same (a fee or discount set
      // back to what it was), or one the edit has just settled: the sync
      // reset its invoice to a draft, so it goes back out, paid in full.
      if (
        extraMinor === 0 &&
        (before.status === 'paid' || settledByEdit) &&
        invoiceWasOut
      ) {
        await this.invoiceService.issueInvoice(
          invBefore.id,
          {},
          companyId,
          actor.id,
          { tx },
          { autoSyncZoho: false },
        );
        await tx
          .update(invoices)
          .set({
            paidMinor: totalMinor,
            balanceMinor: 0,
            status: 'paid' as any,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, invBefore.id))
          .execute();
      }

      if (settledByEdit) {
        await tx
          .update(orders)
          .set({
            status: 'paid' as any,
            paidAt: sql`coalesce(${orders.paidAt}, now())`,
            updatedAt: new Date(),
          })
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
        await tx.insert(orderEvents).values({
          companyId,
          orderId,
          type: 'marked_paid',
          fromStatus: before.status,
          toStatus: 'paid',
          actorUserId: actor.id,
          message: `Paid in full after the edit: order now ${naira(totalMinor)}, ${naira(paidBefore)} paid`,
          meta: { paidMinor: paidBefore, totalMinor },
        } as any);
      }

      if (extraMinor <= 0) {
        return {
          result,
          creditedMinor: 0,
          creditEntryId: null as string | null,
        };
      }

      // Points are never turned into store credit: they only cover what's
      // still to pay.
      if (opts.change === 'points') {
        const leftMinor = Number(before.totalMinor ?? 0) - paidBefore;
        throw new BadRequestException(
          `Those points are worth more than the ${naira(leftMinor)} left to pay on this order. Use fewer points.`,
        );
      }

      if (!keep) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'ORDER_BELOW_PAID',
          message: `That takes the order to ${naira(totalMinor)}, below the ${naira(paidBefore)} already paid. The ${naira(extraMinor)} difference goes on the customer's store credit.`,
          paidMinor: paidBefore,
          totalMinor,
          extraMinor,
        });
      }
      if (!before.customerId) {
        throw new BadRequestException(
          `Add a customer to this order to keep the ${naira(extraMinor)} as their store credit.`,
        );
      }

      const credit = creditFor(opts.change, before.status === 'paid');
      const issued = await this.storeCredit.issueInTx(tx, {
        companyId,
        customerId: before.customerId,
        amountMinor: extraMinor,
        kind: credit.kind,
        currency: before.currency,
        orderId,
        note: credit.note,
        createdByUserId: actor.id,
      });

      // The invoice goes back out, paid in full at its new total: the
      // rest of what was paid is now the customer's credit.
      if (invBefore) {
        if (invoiceWasOut) {
          await this.invoiceService.issueInvoice(
            invBefore.id,
            {},
            companyId,
            actor.id,
            { tx },
            { autoSyncZoho: false },
          );
        }
        await tx
          .update(invoices)
          .set({
            paidMinor: totalMinor,
            balanceMinor: 0,
            ...(invoiceWasOut ? { status: 'paid' as any } : {}),
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, invBefore.id))
          .execute();
      }

      // Paid in full now, if it wasn't already.
      const kept = (
        STATUSES_KEPT_ON_FULL_PAYMENT as readonly string[]
      ).includes(before.status);
      const statusAfter = kept ? before.status : 'paid';
      await tx
        .update(orders)
        .set({
          status: statusAfter as any,
          paidAt: sql`coalesce(${orders.paidAt}, now())`,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'store_credit_issued',
        fromStatus: before.status,
        toStatus: statusAfter,
        actorUserId: actor.id,
        message: `${naira(extraMinor)} kept as the customer's store credit (paid ${naira(paidBefore)}, order now ${naira(totalMinor)})`,
        meta: { paidMinor: paidBefore, totalMinor, extraMinor },
      } as any);

      return {
        result,
        creditedMinor: extraMinor,
        creditEntryId: issued.entry.id as string | null,
      };
    });

    await this.cache.bumpCompanyVersion(companyId);
    if (out.creditEntryId) {
      void this.storeCredit.notifyIssued(companyId, out.creditEntryId);
    }
    return { result: out.result, creditedMinor: out.creditedMinor };
  }

  /**
   * A paid order that grew: back to awaiting payment for the difference.
   * Its invoice, reset to a draft by the edit, is issued again with what
   * was paid kept on it, so it reads part-paid. When it was first paid
   * (paidAt) stays as it was.
   */
  private async reopenForPaymentInTx(
    tx: Tx,
    p: {
      companyId: string;
      orderId: string;
      actor: User;
      invoiceId: string | null;
      paidMinor: number;
      totalMinor: number;
    },
  ) {
    if (p.invoiceId) {
      await this.invoiceService.issueInvoice(
        p.invoiceId,
        {},
        p.companyId,
        p.actor.id,
        { tx },
        { autoSyncZoho: false },
      );
    }
    await tx
      .update(orders)
      .set({ status: 'pending_payment' as any, updatedAt: new Date() })
      .where(and(eq(orders.companyId, p.companyId), eq(orders.id, p.orderId)))
      .execute();
    await tx.insert(orderEvents).values({
      companyId: p.companyId,
      orderId: p.orderId,
      type: 'reopened_for_payment',
      fromStatus: 'paid',
      toStatus: 'pending_payment',
      actorUserId: p.actor.id,
      message: `Order grew after it was paid: now ${naira(p.totalMinor)}, ${naira(p.paidMinor)} paid, ${naira(p.totalMinor - p.paidMinor)} to pay`,
      meta: {
        paidMinor: p.paidMinor,
        totalMinor: p.totalMinor,
        owedMinor: p.totalMinor - p.paidMinor,
      },
    } as any);
  }
}
