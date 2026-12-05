import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { resolveReceivedInto } from 'src/domains/billing/payment/payment-received-into';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  bookingPaymentAttempts,
  bookingResources,
  orders,
  payments,
  services,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import {
  PaystackService,
  PaystackTransactionNotFoundException,
} from 'src/domains/billing/payment/services/paystack.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { AppointmentOrdersService } from 'src/domains/commerce/orders/appointment-orders.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { BookingRequestAdminNotificationService } from 'src/domains/notification/email/services/booking-request-admin.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { BookingTransferDueNotificationService } from 'src/domains/notification/email/services/booking-transfer-due.service';
import { AppointmentsService } from './appointments.service';
import { BookingCheckoutService } from './booking-checkout.service';
import { StartBookingCheckoutInput } from '../input/start-booking-checkout.type';

type Attempt = typeof bookingPaymentAttempts.$inferSelect;
type VerifiedCharge = Awaited<ReturnType<PaystackService['verifyTransaction']>>;

/** How long the slot is held while the guest pays. */
export const BOOKING_PAYMENT_HOLD_MINUTES = 30;
/** A transfer takes longer: a day to send it (or the proof), then the merchant decides. */
export const BANK_TRANSFER_HOLD_MINUTES = 24 * 60;

export type BookingPaymentState =
  | { state: 'paid'; appointmentId: string }
  // Paid, but the merchant has to sort the booking out by hand.
  | { state: 'received' }
  | { state: 'pending' }
  | { state: 'failed'; message: string | null };

// Paystack references are unique per account; the tail of the attempt's UUIDv7 is its random part.
export function bookingAttemptReference(attemptId: string): string {
  return `BKG-${attemptId.replace(/[^a-zA-Z0-9]/g, '').slice(-12)}`;
}

/**
 * What a booking charges to book: the service's deposit when it has one,
 * else the full price of the service and its add-ons.
 */
export function bookingCharge(input: {
  priceMinor: number | null;
  depositMinor: number | null;
  addonsTotalMinor: number;
}): { kind: 'deposit' | 'full'; amountMinor: number } {
  if (input.depositMinor && input.depositMinor > 0) {
    return { kind: 'deposit', amountMinor: input.depositMinor };
  }
  return {
    kind: 'full',
    amountMinor: (input.priceMinor ?? 0) + input.addonsTotalMinor,
  };
}

const money = (currency: string, minor: number) =>
  `${currency} ${(minor / 100).toLocaleString('en-NG')}`;

/**
 * Paying to book, for the booking themes. The slot is held as a 'pending'
 * appointment while the guest pays by Paystack (the merchant's own keys on
 * Enterprise, SalesCenta's with their subaccount otherwise, exactly as
 * product checkout). Once a payment is confirmed (by the guest's browser,
 * the webhook or the reconcile sweep, whichever comes first) it becomes
 * the booking's order and payment, and the booking is confirmed.
 */
@Injectable()
export class BookingPaymentsService {
  private readonly logger = new Logger(BookingPaymentsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly bookingCheckout: BookingCheckoutService,
    private readonly appointments: AppointmentsService,
    private readonly appointmentOrders: AppointmentOrdersService,
    private readonly paystack: PaystackService,
    private readonly payment: PaymentService,
    private readonly notifications: NotificationsService,
    private readonly bookingRequestAdminEmail: BookingRequestAdminNotificationService,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly bookingTransferDueEmail: BookingTransferDueNotificationService,
  ) {}

  /**
   * Holds the slot and starts a Paystack payment for it. Returns what the
   * storefront needs to open Paystack's popup.
   */
  async start(
    companyId: string,
    dto: StartBookingCheckoutInput,
    input: { callbackUrl?: string | null },
    ip?: string,
  ) {
    if (!(await this.payToBookMethods(companyId, dto.storeId)).paystack) {
      throw new BadRequestException('This store does not take payment online');
    }

    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, dto.storeId),
        eq(services.id, dto.serviceId),
      ),
    });
    if (!service) throw new NotFoundException('Service not found');
    if (service.priceMinor === null || service.pricingType === 'custom') {
      throw new BadRequestException(
        'This service is booked by enquiry, not online',
      );
    }

    const held = await this.bookingCheckout.start(companyId, dto, ip, {
      holdMinutes: BOOKING_PAYMENT_HOLD_MINUTES,
    });
    const appointment = held.appointment;
    const { kind, amountMinor } = bookingCharge({
      priceMinor: appointment.priceMinor as number | null,
      depositMinor: appointment.depositMinor as number | null,
      addonsTotalMinor: held.addonsTotalMinor,
    });

    if (!(amountMinor > 0)) {
      await this.releaseHold(companyId, appointment.id, 'Nothing to pay');
      throw new BadRequestException('Nothing to pay for this booking');
    }

    // Recorded before Paystack hears of it, so a payment can never arrive for an attempt we have no row for.
    const id = defaultId();
    const reference = bookingAttemptReference(id);
    await this.db
      .insert(bookingPaymentAttempts)
      .values({
        id,
        companyId,
        storeId: dto.storeId,
        appointmentId: appointment.id,
        provider: 'paystack',
        reference,
        kind,
        amountMinor,
        currency: appointment.currency,
      })
      .execute();

    let accessCode: string | null = null;
    try {
      const init = await this.paystack.initializeTransaction({
        companyId,
        storeId: dto.storeId,
        email: dto.guestEmail,
        amount: amountMinor / 100,
        currency: appointment.currency,
        reference,
        callbackUrl: input.callbackUrl ?? undefined,
        metadata: { bookingAttemptId: id, appointmentId: appointment.id },
      });
      accessCode = init.data.accessCode ?? null;
    } catch (err) {
      // Free the slot rather than leave it held for a payment that can't start.
      await this.releaseHold(
        companyId,
        appointment.id,
        'Payment could not start',
      );
      throw err;
    }
    if (!accessCode) {
      await this.releaseHold(
        companyId,
        appointment.id,
        'Payment could not start',
      );
      throw new BadRequestException('Paystack did not start the payment');
    }

    await this.db
      .update(bookingPaymentAttempts)
      .set({ accessCode, updatedAt: new Date() })
      .where(eq(bookingPaymentAttempts.id, id))
      .execute();

    return {
      attemptId: id,
      appointmentId: appointment.id,
      reference,
      accessCode,
      kind,
      amountMinor,
      currency: appointment.currency,
      holdExpiresAt: appointment.holdExpiresAt,
    };
  }

  /** The ways this store's booking theme takes a booking; none when not pay-to-book. */
  private async payToBookMethods(companyId: string, storeId: string) {
    const none = { paystack: false, bankTransfer: null, whatsapp: false };
    if (!(await this.bookingCheckout.takesPaymentToBook(companyId, storeId))) {
      return none;
    }
    return this.bookingCheckout.bookingMethods(companyId, storeId);
  }

  /**
   * The two ways to book without paying online:
   * - bank_transfer: the slot is held while the guest transfers the
   *   deposit (or full price). It gets its order and a pending bank
   *   transfer payment now, so the guest can upload proof as for any
   *   order; the merchant confirming the transfer confirms the booking.
   * - whatsapp: a booking request the merchant accepts or declines, with
   *   a link to continue the conversation on WhatsApp.
   */
  async request(
    companyId: string,
    dto: StartBookingCheckoutInput,
    method: 'bank_transfer' | 'whatsapp',
    ip?: string,
  ) {
    const methods = await this.payToBookMethods(companyId, dto.storeId);

    if (method === 'whatsapp') {
      if (!methods.whatsapp) {
        throw new BadRequestException(
          'This store does not take WhatsApp bookings',
        );
      }
      const requested = await this.bookingCheckout.start(companyId, dto, ip, {
        approval: true,
      });
      return {
        method,
        appointmentId: requested.appointmentId,
        whatsappUrl: requested.whatsappUrl,
      };
    }

    const bank = methods.bankTransfer;
    if (!bank) {
      throw new BadRequestException('This store does not take bank transfers');
    }
    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, dto.storeId),
        eq(services.id, dto.serviceId),
      ),
    });
    if (!service) throw new NotFoundException('Service not found');
    if (service.priceMinor === null || service.pricingType === 'custom') {
      throw new BadRequestException(
        'This service is booked by enquiry, not online',
      );
    }

    const held = await this.bookingCheckout.start(companyId, dto, ip, {
      holdMinutes: BANK_TRANSFER_HOLD_MINUTES,
    });
    const appointment = held.appointment;
    const { kind, amountMinor } = bookingCharge({
      priceMinor: appointment.priceMinor as number | null,
      depositMinor: appointment.depositMinor as number | null,
      addonsTotalMinor: held.addonsTotalMinor,
    });
    if (!(amountMinor > 0)) {
      await this.releaseHold(companyId, appointment.id, 'Nothing to pay');
      throw new BadRequestException('Nothing to pay for this booking');
    }

    // What the guest quotes on the transfer, so the merchant can match it.
    const reference = `BKG-${appointment.id
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(-8)
      .toUpperCase()}`;

    // Its order and the pending payment to send proof against. If they can't
    // be made, free the slot rather than leave it held for a day behind an
    // error the guest can't get past.
    let paymentId: string;
    try {
      paymentId = await this.createTransferPayment(
        companyId,
        dto.storeId,
        appointment,
        { amountMinor, kind, reference },
      );
    } catch (err) {
      await this.releaseHold(
        companyId,
        appointment.id,
        'Booking could not be set up for a transfer',
      );
      throw err;
    }

    // The guest's own copy of what to pay and where, in case they close the page.
    await this.emailTransferDetails(appointment, {
      companyId,
      storeId: dto.storeId,
      amountMinor,
      kind,
      totalMinor:
        ((appointment.priceMinor as number | null) ?? 0) +
        held.addonsTotalMinor,
      reference,
      bank,
    });

    await this.tellMerchant(
      { companyId, storeId: dto.storeId, appointmentId: appointment.id },
      {
        title: 'New booking awaiting a transfer',
        body: (guest, serviceName) =>
          `${guest} booked ${serviceName} and is paying ${money(appointment.currency, amountMinor)} by transfer (ref ${reference}). Confirm the payment when it arrives.`,
      },
    );

    return {
      method,
      appointmentId: appointment.id,
      paymentId,
      kind,
      amountMinor,
      currency: appointment.currency,
      reference,
      holdExpiresAt: appointment.holdExpiresAt,
      bankDetails: {
        accountName: bank.accountName ?? null,
        accountNumber: bank.accountNumber,
        bankName: bank.bankName ?? null,
        sortCode: bank.sortCode ?? null,
        instructions: bank.instructions ?? null,
      },
      requireProof: !!bank.requireProof,
    };
  }

  private async createTransferPayment(
    companyId: string,
    storeId: string,
    appointment: { id: string; currency: string },
    charge: { amountMinor: number; kind: string; reference: string },
  ): Promise<string> {
    return this.db.transaction(async (tx) => {
      const ensured = await this.appointmentOrders.ensureOrderForAppointment(
        tx as any,
        companyId,
        appointment.id,
      );
      // The order page and Orders show it as a transfer, like a shop order paid that way.
      await tx
        .update(orders)
        .set({ paymentMethodType: 'bank_transfer', updatedAt: new Date() })
        .where(eq(orders.id, ensured.orderId))
        .execute();
      // The checkout account, the one the transfer details email shows.
      const bankAccountId = await resolveReceivedInto(tx, {
        companyId,
        storeId,
        method: 'bank_transfer',
      });
      const [row] = await tx
        .insert(payments)
        .values({
          companyId,
          storeId,
          orderId: ensured.orderId,
          method: 'bank_transfer',
          bankAccountId,
          status: 'pending',
          currency: appointment.currency,
          amountMinor: charge.amountMinor,
          reference: charge.reference,
          meta: { appointmentId: appointment.id, kind: charge.kind },
        } as any)
        .returning({ id: payments.id })
        .execute();
      return row.id as string;
    });
  }

  private async emailTransferDetails(
    appointment: {
      id: string;
      serviceId: string;
      resourceId: string;
      guestName: string;
      guestEmail: string;
      startAt: Date | string;
      endAt: Date | string;
      currency: string;
      holdExpiresAt?: Date | string | null;
    },
    input: {
      companyId: string;
      storeId: string;
      amountMinor: number;
      kind: 'deposit' | 'full';
      totalMinor: number;
      reference: string;
      bank: {
        accountName?: string | null;
        accountNumber: string;
        bankName?: string | null;
        sortCode?: string | null;
        instructions?: string | null;
      };
    },
  ) {
    try {
      const [store, service, resource] = await Promise.all([
        this.db.query.stores.findFirst({ where: eq(stores.id, input.storeId) }),
        this.db.query.services.findFirst({
          where: eq(services.id, appointment.serviceId),
        }),
        this.db.query.bookingResources.findFirst({
          where: eq(bookingResources.id, appointment.resourceId),
        }),
      ]);
      const iso = (v: Date | string) =>
        v instanceof Date ? v.toISOString() : new Date(v).toISOString();

      await this.bookingTransferDueEmail.sendBookingTransferDueEmail({
        toEmail: appointment.guestEmail,
        companyId: input.companyId,
        storeId: input.storeId,
        appointmentId: appointment.id,
        serviceName: service?.name ?? 'your appointment',
        startAt: iso(appointment.startAt),
        endAt: iso(appointment.endAt),
        guestName: appointment.guestName,
        storeName: store?.name,
        timezone: resource?.timezone ?? null,
        locale: store?.defaultLocale ?? null,
        amountMinor: input.amountMinor,
        currency: appointment.currency,
        kind: input.kind,
        totalMinor: input.totalMinor,
        holdExpiresAt: appointment.holdExpiresAt
          ? iso(appointment.holdExpiresAt)
          : null,
        reference: input.reference,
        bankDetails: {
          bankName: input.bank.bankName ?? null,
          accountName: input.bank.accountName ?? null,
          accountNumber: input.bank.accountNumber,
          sortCode: input.bank.sortCode ?? null,
          instructions: input.bank.instructions ?? null,
        },
        contactEmail: store?.storeEmail ?? null,
      });
    } catch (err) {
      // The booking stands; the done page has the same details.
      this.logger.error(
        `[BookingPayment] transfer details email for ${appointment.id} failed`,
        err,
      );
    }
  }

  /**
   * The guest sent proof of a booking's transfer: the slot stays held until
   * the merchant decides, rather than lapsing while they check their bank.
   */
  async onEvidenceUploaded(companyId: string, paymentId: string) {
    const [payment] = await this.db
      .select({ orderId: payments.orderId })
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .limit(1)
      .execute();
    if (!payment?.orderId) return;

    await this.db
      .update(appointments)
      .set({ holdExpiresAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.orderId, payment.orderId),
          eq(appointments.status, 'pending'),
        ),
      )
      .execute();
  }

  /**
   * The merchant confirmed a bank transfer on an order: when it's a held
   * booking's, the booking is paid and confirmed (the guest gets their
   * confirmation, showing what they paid).
   */
  async onOrderPaymentConfirmed(companyId: string, orderId: string) {
    const [appt] = await this.db
      .select({ id: appointments.id, status: appointments.status })
      .from(appointments)
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.orderId, orderId),
        ),
      )
      .limit(1)
      .execute();
    if (!appt) return;

    await this.db
      .update(appointments)
      .set({ paymentStatus: 'succeeded', updatedAt: new Date() })
      .where(eq(appointments.id, appt.id))
      .execute();

    if (appt.status === 'pending') {
      await this.appointments.updateStatus(companyId, appt.id, {
        status: 'confirmed',
      } as any);
    }
  }

  /** The storefront's status poll: confirms if paid, scoped to its store. */
  async status(
    companyId: string,
    storeId: string,
    attemptId: string,
  ): Promise<BookingPaymentState> {
    const [attempt] = await this.db
      .select()
      .from(bookingPaymentAttempts)
      .where(
        and(
          eq(bookingPaymentAttempts.id, attemptId),
          eq(bookingPaymentAttempts.companyId, companyId),
          eq(bookingPaymentAttempts.storeId, storeId),
        ),
      )
      .limit(1)
      .execute();
    if (!attempt) throw new NotFoundException('Payment not found');
    return this.confirm(attempt);
  }

  async confirmById(attemptId: string): Promise<BookingPaymentState | null> {
    const [attempt] = await this.db
      .select()
      .from(bookingPaymentAttempts)
      .where(eq(bookingPaymentAttempts.id, attemptId))
      .limit(1)
      .execute();
    return attempt ? this.confirm(attempt) : null;
  }

  async confirm(attempt: Attempt): Promise<BookingPaymentState> {
    if (attempt.status === 'paid') {
      return { state: 'paid', appointmentId: attempt.appointmentId };
    }
    if (attempt.status === 'needs_review') return { state: 'received' };

    let charge: VerifiedCharge;
    try {
      // With the store's own credentials, as checkout: an Enterprise store's booking can't be paid by a charge on our account.
      charge = await this.paystack.verifyTransaction(
        attempt.companyId,
        attempt.storeId,
        attempt.reference,
      );
    } catch (err) {
      if (err instanceof PaystackTransactionNotFoundException) {
        return { state: 'pending' };
      }
      throw err;
    }

    if (!charge.verified) {
      if (charge.status === 'failed') {
        await this.setStatus(attempt, 'failed');
        return { state: 'failed', message: charge.gatewayResponse ?? null };
      }
      return { state: 'pending' };
    }

    const amountMinor = Math.round(Number(charge.amount ?? 0) * 100);
    const currency = charge.currency ?? attempt.currency;
    const metadata = (charge.raw?.metadata ?? {}) as Record<string, any>;
    if (
      metadata.bookingAttemptId !== attempt.id ||
      metadata.appointmentId !== attempt.appointmentId ||
      amountMinor !== attempt.amountMinor ||
      currency !== attempt.currency
    ) {
      this.logger.error(
        `[BookingPayment][ALERT] ${attempt.reference} paid ${money(currency, amountMinor)} for ${JSON.stringify(metadata)}, not attempt ${attempt.id}; refusing it`,
      );
      throw new BadRequestException('This payment does not match the booking.');
    }
    await this.paystack.assertPaidToCompany(attempt.companyId, charge.raw);

    // The hold may have lapsed while the guest paid. Put the booking back if
    // the slot is still free; if someone else has it now, the merchant sorts
    // it out.
    const reinstated = await this.reinstateIfLapsed(attempt);
    if (!reinstated) {
      return this.holdForReview(
        attempt,
        charge,
        'the time hold ran out and the slot was no longer free',
      );
    }

    // The booking's order, and a pending payment for this charge to finalise.
    // Inside one transaction that locks the appointment, so the browser and
    // the webhook confirming at once can't add two payments.
    let orderId: string;
    try {
      orderId = await this.db.transaction(async (tx) => {
        const ensured = await this.appointmentOrders.ensureOrderForAppointment(
          tx as any,
          attempt.companyId,
          attempt.appointmentId,
        );
        const [existing] = await tx
          .select({ id: payments.id })
          .from(payments)
          .where(
            and(
              eq(payments.orderId, ensured.orderId),
              eq(payments.providerRef, attempt.reference),
            ),
          )
          .limit(1)
          .execute();
        if (!existing) {
          await tx
            .insert(payments)
            .values({
              companyId: attempt.companyId,
              storeId: attempt.storeId,
              orderId: ensured.orderId,
              method: 'gateway',
              provider: 'paystack',
              status: 'pending',
              currency: attempt.currency,
              amountMinor: attempt.amountMinor,
              reference: attempt.reference,
              providerRef: attempt.reference,
              meta: {
                appointmentId: attempt.appointmentId,
                bookingAttemptId: attempt.id,
                kind: attempt.kind,
              },
            } as any)
            .execute();
        }
        return ensured.orderId;
      });
    } catch (err) {
      if (err instanceof BadRequestException) {
        return this.holdForReview(
          attempt,
          charge,
          `the booking's order couldn't be created (${err.message})`,
        );
      }
      throw err;
    }

    let finalized: any;
    try {
      finalized = await this.payment.finalizeGatewayPaymentForOrder({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        orderId,
        provider: 'paystack',
        providerRef: attempt.reference,
        providerEventId: null,
        amountMinor: attempt.amountMinor,
        currency: attempt.currency,
        paidAt: charge.paidAt ?? null,
        platformFeeMinor: charge.split.platformFeeMinor ?? null,
        gatewayFeeMinor: charge.split.gatewayFeeMinor ?? null,
        merchantSettledMinor: charge.split.merchantSettledMinor ?? null,
        settlementModel: charge.split.settlementModel,
        meta: {
          appointmentId: attempt.appointmentId,
          bookingAttemptId: attempt.id,
          kind: attempt.kind,
          gatewayResponse: charge.gatewayResponse ?? null,
          channel: charge.channel ?? null,
          authorization: charge.authorization ?? null,
          customer: charge.customer ?? null,
          raw: charge.raw ?? null,
        },
        confirmedByUserId: null,
      });
    } catch (err) {
      if (err instanceof BadRequestException) {
        return this.holdForReview(
          attempt,
          charge,
          `the payment couldn't be recorded on order ${orderId} (${err.message})`,
        );
      }
      throw err;
    }

    await this.db
      .update(appointments)
      .set({ paymentStatus: 'succeeded', orderId, updatedAt: new Date() })
      .where(eq(appointments.id, attempt.appointmentId))
      .execute();

    // Into 'confirmed' sends the guest their confirmation (with what they paid).
    const [appt] = await this.db
      .select({ status: appointments.status })
      .from(appointments)
      .where(eq(appointments.id, attempt.appointmentId))
      .limit(1)
      .execute();
    if (appt?.status === 'pending') {
      await this.appointments.updateStatus(
        attempt.companyId,
        attempt.appointmentId,
        {
          status: 'confirmed',
        } as any,
      );
    }

    await this.db
      .update(bookingPaymentAttempts)
      .set({
        status: 'paid',
        orderId,
        paidAt: charge.paidAt ? new Date(charge.paidAt) : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(bookingPaymentAttempts.id, attempt.id))
      .execute();

    // The browser, the webhook and the sweep can all land here for one payment; only the first tells the merchant.
    if (!finalized?.alreadyProcessed) {
      await this.tellMerchant(attempt, {
        title: 'New paid booking',
        body: (guest, serviceName) =>
          `${guest} booked ${serviceName} and paid ${money(attempt.currency, attempt.amountMinor)}`,
      });
    }

    return { state: 'paid', appointmentId: attempt.appointmentId };
  }

  /**
   * A lapsed hold is cancelled by the sweep. Puts it back to 'pending' when
   * the slot is still free (the exclusion constraint refuses it otherwise).
   */
  private async reinstateIfLapsed(attempt: Attempt): Promise<boolean> {
    const [appt] = await this.db
      .select({
        status: appointments.status,
        cancellationReason: appointments.cancellationReason,
      })
      .from(appointments)
      .where(eq(appointments.id, attempt.appointmentId))
      .limit(1)
      .execute();
    if (!appt) return false;
    if (appt.status === 'pending' || appt.status === 'confirmed') return true;

    // Only a hold the sweep released; a booking someone cancelled stays cancelled.
    const lapsedHold =
      appt.status === 'cancelled' &&
      (appt.cancellationReason ?? '').startsWith('Booking hold expired');
    if (!lapsedHold) return false;

    try {
      await this.db
        .update(appointments)
        .set({
          status: 'pending',
          cancelledAt: null,
          cancellationReason: null,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, attempt.appointmentId))
        .execute();
      return true;
    } catch {
      // The slot went to someone else in the meantime.
      return false;
    }
  }

  private async releaseHold(
    companyId: string,
    appointmentId: string,
    why: string,
  ) {
    await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: why,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
          eq(appointments.status, 'pending'),
        ),
      )
      .execute()
      .catch((err) =>
        this.logger.error(
          `[BookingPayment] couldn't release hold ${appointmentId}`,
          err,
        ),
      );
  }

  private async setStatus(attempt: Attempt, status: Attempt['status']) {
    await this.db
      .update(bookingPaymentAttempts)
      .set({ status, updatedAt: new Date() })
      .where(eq(bookingPaymentAttempts.id, attempt.id))
      .execute();
  }

  private async holdForReview(
    attempt: Attempt,
    charge: VerifiedCharge,
    reason: string,
  ): Promise<BookingPaymentState> {
    await this.db
      .update(bookingPaymentAttempts)
      .set({
        status: 'needs_review',
        paidAt: charge.paidAt ? new Date(charge.paidAt) : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(bookingPaymentAttempts.id, attempt.id))
      .execute();

    this.logger.error(
      `[BookingPayment][ALERT] ${attempt.reference} was paid but ${reason}`,
    );
    await this.notifications
      .create({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        channel: 'both',
        type: 'payment_received',
        title: 'Booking payment needs your attention',
        body: `A guest paid ${money(attempt.currency, attempt.amountMinor)} (Paystack ${attempt.reference}) to book, but ${reason}. Rebook them for another time, or refund the payment.`,
        data: {
          appointmentId: attempt.appointmentId,
          reference: attempt.reference,
        },
      })
      .catch((err) =>
        this.logger.error(
          `[BookingPayment] couldn't notify about ${attempt.reference}`,
          err,
        ),
      );

    return { state: 'received' };
  }

  /** The merchant hears about a new booking: in-app, push and email. */
  private async tellMerchant(
    attempt: { companyId: string; storeId: string; appointmentId: string },
    notice: {
      title: string;
      body: (guestName: string, serviceName: string) => string;
    },
  ) {
    const appt = await this.db.query.appointments.findFirst({
      where: eq(appointments.id, attempt.appointmentId),
    });
    if (!appt) return;
    const service = await this.db.query.services.findFirst({
      where: eq(services.id, appt.serviceId),
    });

    await this.notifications
      .create({
        companyId: attempt.companyId,
        storeId: attempt.storeId,
        type: 'new_booking',
        title: notice.title,
        body: notice.body(appt.guestName, service?.name ?? 'a service'),
        data: { appointmentId: appt.id },
        channel: 'both',
      })
      .catch((err) =>
        this.logger.error(
          `[BookingPayment] in-app notice for ${appt.id} failed`,
          err,
        ),
      );

    const meta = (appt.metadata ?? {}) as {
      addons?: { id?: string; name: string; priceMinor: number }[];
      addonResponses?: Record<string, string>;
    };
    const recipients = await this.notificationPrefs
      .storeEmailRecipients(attempt.storeId, 'bookings')
      .catch(() => [] as string[]);
    for (const toEmail of recipients) {
      await this.bookingRequestAdminEmail
        .sendBookingRequestAdminEmail({
          toEmail,
          appointmentId: appt.id,
          serviceName: service?.name ?? 'a service',
          startAt: (appt.startAt as Date).toISOString(),
          guestName: appt.guestName,
          guestEmail: appt.guestEmail,
          guestPhone: appt.guestPhone ?? undefined,
          priceMinor: appt.priceMinor as number | null,
          currency: appt.currency,
          addons: meta.addons?.map((a) => ({
            name: a.name,
            priceMinor: a.priceMinor,
            response: a.id ? meta.addonResponses?.[a.id] : undefined,
          })),
          customerNote: appt.customerNote ?? undefined,
        } as any)
        .catch((err) =>
          this.logger.error(
            `[BookingPayment] booking email for ${appt.id} failed`,
            err,
          ),
        );
    }
  }
}
