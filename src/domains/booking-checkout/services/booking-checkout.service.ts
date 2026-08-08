import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  orders,
  orderItems,
  orderCounters,
  orderEvents,
  payments,
  services,
  appointments,
} from 'src/infrastructure/drizzle/schema';
import { sql } from 'drizzle-orm';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/channels/admin/common/guards/subscription-status.util';
import { planHasFeature } from 'src/channels/admin/common/guards/plan-features.map';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { BookingCheckoutStartedNotificationService } from 'src/domains/notification/email/services/booking-checkout-started.service';
import { StartBookingCheckoutInput } from '../input/start-booking-checkout.type';

// Emergency kill switch, independent of the plan-feature gate — a plan
// gate can't be flipped off without downgrading a customer's plan, so
// this is the actual "disable without a rollback" mechanism. Matches the
// boolean-string env var convention already used in this codebase (e.g.
// ALLOW_LOCALHOST).
function bookingCheckoutEnabled(): boolean {
  return process.env.BOOKING_CHECKOUT_ENABLED !== 'false';
}

@Injectable()
export class BookingCheckoutService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly appointments: AppointmentsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly stores: StoresService,
    private readonly checkoutStartedEmail: BookingCheckoutStartedNotificationService,
  ) {}

  private async assertEnabled(companyId: string) {
    if (!bookingCheckoutEnabled()) {
      throw new BadRequestException(
        'Booking checkout is temporarily unavailable',
      );
    }

    const sub = await this.subscriptions.getWithPlan(companyId);
    const usable = !!sub && isSubscriptionUsable(sub);
    const hasFeature =
      usable &&
      (sub!.status === 'trialing' ||
        planHasFeature(sub!.plan?.name as string, 'bookings'));

    if (!hasFeature) {
      throw new BadRequestException(
        'Paid bookings are not available on this plan',
      );
    }
  }

  // Same order-number generation `checkout.service.ts` already uses for
  // every other order — a plain counter row per company, not duplicated
  // logic, just re-implemented here since it's a private method there and
  // this domain deliberately doesn't route through CheckoutService.complete()
  // (see Phase 3 plan notes: checkouts/checkout_items are structurally
  // 1:1 with a cart, which booking-checkout doesn't have).
  private async generateOrderNumber(tx: any, companyId: string) {
    const [row] = await tx
      .insert(orderCounters)
      .values({ companyId, nextNumber: 1, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: orderCounters.companyId,
        set: {
          nextNumber: sql`${orderCounters.nextNumber} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ nextNumber: orderCounters.nextNumber });

    return `ORD-${String(Number(row.nextNumber)).padStart(6, '0')}`;
  }

  /**
   * Holds the slot (an 'pending' appointment — see AppointmentsService.create's
   * requiresPayment param) and creates a real order + a pending payments row
   * for it, in the same shape checkout.service.ts's complete() creates one,
   * so finalizeGatewayPaymentForOrder (Phase 2) finds and finalizes it the
   * same way it does for a product order.
   *
   * Does not go through CheckoutService.complete() — see the module-level
   * comment on generateOrderNumber for why.
   */
  async start(companyId: string, dto: StartBookingCheckoutInput, ip?: string) {
    await this.assertEnabled(companyId);

    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, dto.storeId),
        eq(services.id, dto.serviceId),
      ),
    });

    if (!service) throw new NotFoundException('Service not found');
    if (!service.isBookableOnline) {
      throw new BadRequestException(
        'This service is not bookable online — Enquire Now only',
      );
    }
    if (service.priceMinor === null) {
      throw new BadRequestException(
        'This service has custom pricing and cannot be paid for online',
      );
    }

    // 1) Hold the slot. AppointmentsService.create already does resource
    // auto-selection, deposit-amount calculation, and the EXCLUDE-
    // constraint conflict handling (throws ConflictException if the slot
    // was just taken) — reused as-is, not duplicated.
    const appointment = await this.appointments.create(
      companyId,
      dto.storeId,
      {
        serviceId: dto.serviceId,
        resourceId: dto.resourceId,
        customerId: dto.customerId,
        guestName: dto.guestName,
        guestEmail: dto.guestEmail,
        guestPhone: dto.guestPhone,
        startAt: dto.startAt,
        partySize: dto.partySize,
        customerNote: dto.customerNote,
        source: 'storefront',
      },
      ip,
      undefined, // createdByUserId — storefront booking, no acting admin
      true, // requiresPayment — insert as 'pending', not auto-confirmed
    );

    const wantsDepositOnly = !!(dto.payDepositOnly && appointment.depositMinor);
    const amountDueMinor = wantsDepositOnly
      ? (appointment.depositMinor as number)
      : (appointment.priceMinor as number);

    if (!amountDueMinor || amountDueMinor <= 0) {
      throw new BadRequestException('Nothing to pay for this booking');
    }

    // 2) Create the order + a pending payments row, holdExpiresAt-backed
    // via the appointment itself (the appointment row IS the hold — see
    // AppointmentsService.create's requiresPayment comment).
    const result = await this.db.transaction(async (tx) => {
      const orderNumber = await this.generateOrderNumber(tx, companyId);
      const fullTotalMajor = ((appointment.priceMinor as number) / 100).toFixed(
        2,
      );

      const [order] = await tx
        .insert(orders)
        .values({
          companyId,
          orderNumber,
          storeId: dto.storeId,
          checkoutId: null,
          cartId: null,
          status: 'pending_payment',
          channel: 'online',
          currency: appointment.currency,
          customerId: dto.customerId ?? null,
          // No fulfillment happens for a service order — 'shipping' is
          // the same inert default other non-checkout order-creation
          // paths already use (manual-orders.service.ts,
          // orders.service.ts) when there's nothing to actually ship.
          deliveryMethodType: 'shipping',
          sourceType: 'booking',
          subtotal: fullTotalMajor,
          discountTotal: '0.00',
          taxTotal: '0.00',
          shippingTotal: '0.00',
          total: fullTotalMajor,
          subtotalMinor: appointment.priceMinor as number,
          totalMinor: appointment.priceMinor as number,
          paymentMethodType: 'gateway',
        } as any)
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: order.id,
        type: 'created',
        fromStatus: null,
        toStatus: order.status,
        actorUserId: null,
        ipAddress: ip ?? null,
        message: 'Order created from booking checkout',
        meta: { appointmentId: appointment.id, serviceId: dto.serviceId },
      });

      await tx.insert(orderItems).values({
        companyId,
        orderId: order.id,
        productId: null,
        variantId: null,
        itemType: 'service',
        serviceId: dto.serviceId,
        appointmentId: appointment.id,
        sku: null,
        name: service.name,
        quantity: 1,
        unitPrice: fullTotalMajor,
        lineTotal: fullTotalMajor,
        unitPriceMinor: appointment.priceMinor as number,
        lineTotalMinor: appointment.priceMinor as number,
        metadata: {
          staffId: appointment.resourceId,
          startAt: appointment.startAt,
          endAt: appointment.endAt,
          depositPercent: appointment.depositPercent,
          payDepositOnly: wantsDepositOnly,
          // Lets the storefront's payment page recover the guest's
          // email from just the orderId (getOrderStorefront already
          // returns order_items.metadata) — without this, a guest who
          // loses the checkout-start URL (which carried it as a query
          // param) would have no way back in, since orders.customerId
          // is null for a guest booking and the appointment's own
          // getById route requires the email as proof of ownership to
          // read it back — a chicken-and-egg problem this avoids.
          guestName: dto.guestName,
          guestEmail: dto.guestEmail,
        },
      } as any);

      // Pending payments row, seeded the same way checkout.service.ts
      // seeds one for a gateway checkout — finalizeGatewayPaymentForOrder
      // (Phase 2) locks and finalizes this exact row. amountMinor here is
      // what's actually being requested right now (deposit or full), not
      // necessarily the order total — Phase 2's booking-order branch
      // validates against the real remaining balance regardless of what
      // this row was seeded with.
      const [payment] = await tx
        .insert(payments)
        .values({
          companyId,
          storeId: dto.storeId,
          orderId: order.id,
          method: 'gateway',
          status: 'pending',
          currency: appointment.currency,
          amountMinor: amountDueMinor,
          reference: order.orderNumber,
        } as any)
        .returning()
        .execute();

      // Stamp the hold with its order — once this is set, the hold
      // sweeper leaves the appointment alone even past holdExpiresAt
      // (it's now awaiting payment on a real order, not an abandoned
      // hold; see sweepExpiredHolds).
      await tx
        .update(appointments)
        .set({ orderId: order.id, updatedAt: new Date() })
        .where(
          and(
            eq(appointments.companyId, companyId),
            eq(appointments.id, appointment.id),
          ),
        )
        .execute();

      return { order, payment };
    });

    // Fire-and-forget, after commit — this email is the guest's ONLY
    // durable link back to /booking-checkout/:orderId if they close the
    // tab before paying. Non-fatal: a failed send shouldn't fail a
    // checkout-start request that already succeeded (the hold, order,
    // and payment are all real regardless of whether this email lands).
    const store = await this.stores
      .getStoreById(companyId, dto.storeId)
      .catch(() => null);

    void this.checkoutStartedEmail
      .sendBookingCheckoutStartedEmail({
        toEmail: dto.guestEmail,
        companyId,
        storeId: dto.storeId,
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        serviceName: service.name,
        startAt: (appointment.startAt as Date).toISOString(),
        amountDueMinor,
        currency: appointment.currency,
        isDeposit: wantsDepositOnly,
        storeName: store?.name,
      })
      .catch((err) =>
        console.error('Failed to send booking checkout started email:', err),
      );

    return {
      appointmentId: appointment.id,
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      paymentId: result.payment.id,
      amountDueMinor,
      currency: appointment.currency,
      isDeposit: wantsDepositOnly,
    };
  }

  // Called once the order's payment actually succeeds (from the payment
  // webhook flow, alongside finalizeGatewayPaymentForOrder) — flips the
  // held appointment from 'pending' to 'confirmed'. Not every payment
  // fully pays the order (a deposit doesn't), but the appointment itself
  // is confirmed on ANY successful payment, deposit or full — the
  // customer paid something real and the slot is genuinely theirs now.
  async confirmAppointmentForOrder(companyId: string, orderId: string) {
    const [item] = await this.db
      .select({ appointmentId: orderItems.appointmentId })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
          eq(orderItems.itemType, 'service'),
        ),
      )
      .limit(1)
      .execute();

    if (!item?.appointmentId) return null;

    return this.appointments.updateStatus(companyId, item.appointmentId, {
      status: 'confirmed',
    });
  }

  // Releases abandoned holds — a 'pending' appointment whose holdExpiresAt
  // has passed and that never got an order attached (orderId still null;
  // once an order exists the appointment is awaiting payment on a real
  // order, not an abandoned hold, and stays until that order/payment
  // resolves some other way). Cancelling rather than deleting keeps the
  // row as a record and — critically — removes it from the
  // no_overlapping_appointments EXCLUDE constraint's WHERE (status IN
  // ('pending','confirmed')) predicate, freeing the slot.
  async sweepExpiredHolds(): Promise<number> {
    const expired = await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: 'Booking hold expired before payment',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.status, 'pending'),
          isNull(appointments.orderId),
          lt(appointments.holdExpiresAt, new Date()),
        ),
      )
      .returning({ id: appointments.id })
      .execute();

    return expired.length;
  }
}
