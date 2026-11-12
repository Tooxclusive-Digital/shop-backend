import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  invoices,
  orderEvents,
  orders,
  payments,
  storeCreditEntries,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { ManualOrdersService } from './manual-orders.service';
import { STATUSES_KEPT_ON_FULL_PAYMENT } from './order-status-rules';

type Tx = db;

/** Credit kinds that move money paid on an order onto the customer's
 * balance, so it no longer counts toward the order. */
const MOVED_TO_CREDIT = ['overpaid', 'dropped_item', 'order_reduced'];

const naira = (minor: number) =>
  `₦${(minor / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export type EditWithinPaidOptions = {
  /** Keep whatever has been paid beyond the new total as the customer's
   * store credit, instead of refusing the edit. */
  keepExtraAsCredit?: boolean;
};

/**
 * Edits to an order's items or discount, held to what has been paid
 * (docs/store-credit/plan.md, Phase 1b).
 *
 * The edit, the invoice catching up with it and the check run in one
 * transaction, because the order's new total is only known once its
 * invoice has been redrafted. Then:
 * - the total still covers what was paid: nothing more to do;
 * - it's now below what was paid: refused (ORDER_BELOW_PAID), unless the
 *   person chose to keep the difference as the customer's store credit.
 *   Then the credit is issued, the invoice is issued again and marked paid
 *   at its new total, and the order is paid.
 *
 * This is also how an item comes off a paid order: removing it there is
 * only allowed with keepExtraAsCredit.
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
    const [{ moved }] = await tx
      .select({
        moved: sql<string>`coalesce(sum(${storeCreditEntries.amountMinor}), 0)::text`,
      })
      .from(storeCreditEntries)
      .where(
        and(
          eq(storeCreditEntries.companyId, companyId),
          eq(storeCreditEntries.orderId, orderId),
          inArray(storeCreditEntries.kind, MOVED_TO_CREDIT as any),
        ),
      )
      .execute();
    return Math.max(Number(paid ?? 0) - Number(moved ?? 0), 0);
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

    const out = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({
          status: orders.status,
          customerId: orders.customerId,
          currency: orders.currency,
          orderNumber: orders.orderNumber,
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
            ne(invoices.status, 'void'),
          ),
        )
        .orderBy(desc(invoices.createdAt))
        .limit(1)
        .execute();
      const invoiceWasOut = !!invBefore && invBefore.status !== 'draft';

      // A paid order changes only when the difference is kept as credit.
      const result = await edit(tx, { allowPaid: keep });
      await this.manualOrders.syncInvoiceAfterItems(companyId, orderId, {
        tx,
      });

      const [after] = await tx
        .select({ totalMinor: orders.totalMinor })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
      const totalMinor = Number(after?.totalMinor ?? 0);
      const extraMinor = paidBefore - totalMinor;

      if (extraMinor <= 0) {
        return {
          result,
          creditedMinor: 0,
          creditEntryId: null as string | null,
        };
      }

      if (!keep) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'ORDER_BELOW_PAID',
          message: `That takes the order to ${naira(totalMinor)}, below the ${naira(paidBefore)} already paid. Keep the ${naira(extraMinor)} difference as the customer's store credit, or record a refund instead.`,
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

      const issued = await this.storeCredit.issueInTx(tx, {
        companyId,
        customerId: before.customerId,
        amountMinor: extraMinor,
        kind: before.status === 'paid' ? 'dropped_item' : 'order_reduced',
        currency: before.currency,
        orderId,
        note:
          before.status === 'paid'
            ? 'Items removed from a paid order'
            : 'Order reduced below what was paid',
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
}
