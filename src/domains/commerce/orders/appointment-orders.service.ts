import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  inventoryLocations,
  orderEvents,
  orders,
  payments,
  paymentFiles,
  services,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { ManualOrdersService } from './manual-orders.service';

type TxOrDb = DbType | any;

/**
 * Bridges booking deposits into the commerce order/payment system. Lives
 * here (not in the booking domain) so booking never has to import
 * ManualOrdersService/PaymentService — commerce is the one side allowed
 * to depend on booking, matching appointments.schema.ts's documented
 * soft-reference direction (appointments.orderId has no FK).
 *
 * Deliberately lazy: no order exists for an appointment until the first
 * deposit is actually recorded. Creating an order at booking time would
 * mean an order for every appointment, most of which never get paid —
 * see booking-checkout.service.ts's own "no order or payment record is
 * created here" comment for the same reasoning applied to booking time.
 */
@Injectable()
export class AppointmentOrdersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly manualOrders: ManualOrdersService,
  ) {}

  /**
   * Idempotent: if the appointment already has an orderId, returns it
   * without creating anything new. Must run inside the same transaction
   * as the payment recording that triggers it, so a failure after order
   * creation but before the payment lands leaves the appointment with an
   * orderId but no payment — recoverable, since retrying just records the
   * payment against the now-existing order (still idempotent).
   */
  async ensureOrderForAppointment(
    tx: TxOrDb,
    companyId: string,
    appointmentId: string,
    actor?: User,
    ip?: string,
  ): Promise<{ orderId: string; created: boolean }> {
    const [appointment] = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .for('update')
      .execute();

    if (!appointment) {
      throw new BadRequestException('Appointment not found');
    }

    if (appointment.orderId) {
      return { orderId: appointment.orderId, created: false };
    }

    if (appointment.status === 'cancelled') {
      throw new BadRequestException(
        'Cannot create an order for a cancelled appointment',
      );
    }

    const service = await tx.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.id, appointment.serviceId),
      ),
    });

    // A service-only order has no real inventory concern, but
    // createManualOrder requires an origin location — carry the store's
    // first active one. It's never actually read for a service line
    // (addServiceItem never reserves stock), just satisfies the column.
    const [origin] = await tx
      .select({ id: inventoryLocations.id })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, appointment.storeId),
          eq(inventoryLocations.isActive, true),
        ),
      )
      .limit(1)
      .execute();

    if (!origin) {
      throw new BadRequestException(
        'Store has no active inventory location — add one before recording a deposit',
      );
    }

    const order = await this.manualOrders.createManualOrder(
      companyId,
      {
        storeId: appointment.storeId,
        customerId: appointment.customerId ?? null,
        currency: appointment.currency,
        channel: 'manual',
        sourceType: 'booking',
        originInventoryLocationId: origin.id,
      },
      actor,
      ip,
      { tx },
    );

    await this.manualOrders.addServiceItem(
      companyId,
      {
        orderId: order.id,
        serviceId: appointment.serviceId,
        appointmentId: appointment.id,
        name: service?.name ?? 'Service',
        unitPrice: (appointment.priceMinor ?? 0) / 100,
      },
      actor,
      ip,
      { tx },
    );

    // Addon lines from the snapshot taken at booking time — never
    // re-fetch service_addons here, prices may have changed since.
    const meta = (appointment.metadata ?? {}) as {
      addons?: { id?: string; name: string; priceMinor: number }[];
    };
    for (const addon of meta.addons ?? []) {
      await this.manualOrders.addServiceItem(
        companyId,
        {
          orderId: order.id,
          serviceId: null,
          appointmentId: appointment.id,
          name: addon.name,
          unitPrice: (addon.priceMinor ?? 0) / 100,
        },
        actor,
        ip,
        { tx },
      );
    }

    await tx
      .update(appointments)
      .set({ orderId: order.id, updatedAt: new Date() })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .execute();

    return { orderId: order.id, created: true };
  }

  /**
   * What is still owed on an appointment's order, in minor units.
   *
   * Reads the `payments` ledger rather than `invoices.paidMinor`: booking
   * money is recorded through PaymentService.recordOrderPayment, which
   * writes payments with invoiceId null, so the invoice rollup reads 0
   * for a deposit that was genuinely taken.
   */
  async getOutstandingMinor(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
  ): Promise<{
    totalMinor: number;
    paidMinor: number;
    outstandingMinor: number;
  }> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!order) throw new BadRequestException('Order not found');

    const [{ paid }] = await tx
      .select({
        paid: sql<number>`COALESCE(SUM(${payments.amountMinor}), 0)`,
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

    // Same fallback as recordOrderPayment: some orders never had
    // totalMinor populated.
    const totalMinor =
      Number((order as any).totalMinor) ||
      Math.round(Number((order as any).total ?? 0) * 100);
    const paidMinor = Number(paid ?? 0);

    return {
      totalMinor,
      paidMinor,
      outstandingMinor: Math.max(totalMinor - paidMinor, 0),
    };
  }

  /**
   * Marks a service order fulfilled.
   *
   * Separate from OrdersService.fulfil, which reserves and then deducts
   * stock for every line. A service order has no variant lines at all —
   * addServiceItem never sets variantId — so that path is a guaranteed
   * no-op wrapped in inventory machinery, and any future change to it
   * would be reasoning about stock for a haircut. This writes the status
   * transition and nothing else.
   *
   * fulfilledAt matters beyond bookkeeping: it is the date gross-sales
   * analytics recognises revenue on, so a completed appointment whose
   * order never reaches 'fulfilled' is work done that never counts as a
   * sale.
   */
  async fulfilServiceOrder(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
    actor?: User,
    ip?: string,
    message = 'Service order fulfilled',
  ) {
    const [before] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .for('update')
      .execute();

    if (!before) throw new BadRequestException('Order not found');

    // Already closed out — nothing to do, and re-stamping fulfilledAt
    // would move the revenue-recognition date.
    if (
      ['fulfilled', 'cancelled', 'refunded', 'void'].includes(before.status)
    ) {
      return before;
    }

    const [updated] = await tx
      .update(orders)
      .set({
        status: 'fulfilled',
        fulfilledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .returning()
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'order_fulfilled',
      fromStatus: before.status,
      toStatus: 'fulfilled',
      actorUserId: actor?.id ?? null,
      ipAddress: ip ?? null,
      message,
    });

    return updated;
  }

  /**
   * Closes out the order behind a no-show.
   *
   * Not OrdersService.cancel: that rejects a 'draft' order (which is what
   * a booking order is until money lands) and reads invoices.paidMinor to
   * decide whether a refund is involved — which is 0 for booking deposits,
   * for the reason getOutstandingMinor documents. The refund decision here
   * comes from the merchant instead, who is the only one who knows whether
   * they gave the money back.
   */
  async closeNoShowOrder(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
    depositRefunded: boolean,
    actor?: User,
    ip?: string,
  ) {
    const [before] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .for('update')
      .execute();

    if (!before) throw new BadRequestException('Order not found');

    if (['cancelled', 'refunded', 'void'].includes(before.status)) {
      return before;
    }

    const { paidMinor } = await this.getOutstandingMinor(
      tx,
      companyId,
      orderId,
    );

    // 'refunded' only where there was money to give back. A no-show on a
    // booking that never paid a deposit is just a cancellation.
    const status = depositRefunded && paidMinor > 0 ? 'refunded' : 'cancelled';

    const [updated] = await tx
      .update(orders)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .returning()
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: status === 'refunded' ? 'refunded' : 'order_cancelled',
      fromStatus: before.status,
      toStatus: status,
      actorUserId: actor?.id ?? null,
      ipAddress: ip ?? null,
      message:
        status === 'refunded'
          ? 'Guest did not attend — deposit refunded'
          : paidMinor > 0
            ? 'Guest did not attend — deposit kept'
            : 'Guest did not attend',
    });

    return updated;
  }

  /**
   * A booking held for a bank transfer that never came: its order and the
   * pending payment it was waiting on are cancelled with it, so neither
   * sits in Orders as something still owed. A payment that did succeed
   * leaves the order alone.
   */
  async cancelUnpaidBookingOrder(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
  ) {
    const [paid] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'succeeded'),
        ),
      )
      .limit(1)
      .execute();
    if (paid) return;

    // payment_status has no 'cancelled'. A pending payment nobody sent
    // proof for is just removed; one with proof is never reached here (an
    // upload stops the hold expiring), and is kept regardless.
    await tx
      .delete(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'pending'),
          sql`not exists (select 1 from ${paymentFiles} where ${paymentFiles.paymentId} = ${payments.id})`,
        ),
      )
      .execute();

    await tx
      .update(orders)
      .set({ status: 'cancelled', updatedAt: new Date() } as any)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
  }
}
