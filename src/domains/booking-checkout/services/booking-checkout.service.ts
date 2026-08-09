import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  services,
  appointments,
  serviceAddons,
} from 'src/infrastructure/drizzle/schema';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/channels/admin/common/guards/subscription-status.util';
import { planHasFeature } from 'src/channels/admin/common/guards/plan-features.map';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { buildWhatsAppCheckoutUrl } from 'src/domains/commerce/checkout/helpers/whatsapp-message.helper';
import { BookingRequestAdminNotificationService } from 'src/domains/notification/email/services/booking-request-admin.service';
import { BookingEmailVerificationService } from './booking-email-verification.service';
import { StartBookingCheckoutInput } from '../input/start-booking-checkout.type';

// Emergency kill switch, independent of the plan-feature gate — a plan
// gate can't be flipped off without downgrading a customer's plan, so
// this is the actual "disable without a rollback" mechanism. Matches the
// boolean-string env var convention already used in this codebase (e.g.
// ALLOW_LOCALHOST).
function bookingCheckoutEnabled(): boolean {
  return process.env.BOOKING_CHECKOUT_ENABLED !== 'false';
}

// No online payment is collected for bookings — the merchant confirms and
// arranges payment manually over WhatsApp. This just bounds how long an
// unconfirmed hold blocks the slot before sweepExpiredHolds releases it.
const HOLD_TTL_MINUTES = 24 * 60;

@Injectable()
export class BookingCheckoutService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly appointments: AppointmentsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly stores: StoresService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly bookingRequestAdminEmail: BookingRequestAdminNotificationService,
    private readonly emailVerification: BookingEmailVerificationService,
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

  /**
   * Holds the slot (a 'pending' appointment — see AppointmentsService.create's
   * requiresPayment param) and returns a WhatsApp deep link so the guest can
   * message the merchant directly to arrange payment/confirmation. No order
   * or payment record is created here — if the merchant wants one, they
   * create it manually from the admin dashboard once payment is settled.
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

    const methods = await this.paymentMethods.listStoreMethods(
      companyId,
      dto.storeId,
    );
    const whatsappRow = methods.find(
      (r: any) => r.method === 'whatsapp' && r.isEnabled,
    );
    const whatsappMerchantNumber =
      (whatsappRow?.config as any)?.phoneNumber ?? null;

    if (!whatsappMerchantNumber) {
      throw new BadRequestException(
        'WhatsApp booking is not available for this store',
      );
    }

    // Mandatory — no skip. The storefront wizard verifies the email
    // (send-code/verify-code below) before letting the guest reach this
    // final step; re-checked here so the checkout endpoint can't be
    // called directly to bypass the client-side flow.
    const emailIsVerified = await this.emailVerification.isVerified(
      companyId,
      dto.storeId,
      dto.guestEmail,
    );
    if (!emailIsVerified) {
      throw new BadRequestException('Please verify your email to continue');
    }

    // Selected add-ons are informational only — no payment is collected
    // for them here (see service-addons.schema.ts); re-fetched server-side
    // rather than trusting client-supplied name/price, same principle as
    // re-pricing a cart at checkout. Snapshotted onto the appointment's
    // metadata (not just the WhatsApp message text) so the merchant still
    // has a record of what was requested even if that WhatsApp thread is
    // lost — see AppointmentsService.create's metadata param.
    const addonIds = (dto.addonIds ?? []).filter(Boolean);
    const selectedAddons = addonIds.length
      ? await this.db
          .select({
            id: serviceAddons.id,
            name: serviceAddons.name,
            priceMinor: serviceAddons.priceMinor,
            currency: serviceAddons.currency,
          })
          .from(serviceAddons)
          .where(
            and(
              eq(serviceAddons.companyId, companyId),
              eq(serviceAddons.storeId, dto.storeId),
              eq(serviceAddons.isActive, true),
              isNull(serviceAddons.deletedAt),
              inArray(serviceAddons.id, addonIds),
            ),
          )
          .execute()
      : [];

    // Hold the slot. AppointmentsService.create already does resource
    // auto-selection and the EXCLUDE-constraint conflict handling (throws
    // ConflictException if the slot was just taken) — reused as-is.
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
        metadata: selectedAddons.length
          ? { addons: selectedAddons }
          : undefined,
      },
      ip,
      undefined, // createdByUserId — storefront booking, no acting admin
      true, // requiresPayment — insert as 'pending', not auto-confirmed
      HOLD_TTL_MINUTES,
    );

    const store = await this.stores
      .getStoreById(companyId, dto.storeId)
      .catch(() => null);

    const formatMoney = (amountMinor: number, currency: string) =>
      new Intl.NumberFormat('en-NG', { style: 'currency', currency }).format(
        amountMinor / 100,
      );

    const priceMajor = ((appointment.priceMinor as number) ?? 0) / 100;
    const message = [
      `Hello! I'd like to book ${service.name} at ${store?.name ?? 'your store'}`,
      `Preferred time: ${(appointment.startAt as Date).toISOString()}`,
      priceMajor
        ? `Price: ${new Intl.NumberFormat('en-NG', {
            style: 'currency',
            currency: appointment.currency,
          }).format(priceMajor)}`
        : null,
      selectedAddons.length
        ? [
            'Add-ons:',
            ...selectedAddons.map(
              (a) => `- ${a.name} (${formatMoney(a.priceMinor, a.currency)})`,
            ),
          ].join('\n')
        : null,
      `Name: ${dto.guestName}`,
    ]
      .filter(Boolean)
      .join('\n');

    const whatsappUrl = buildWhatsAppCheckoutUrl(
      whatsappMerchantNumber,
      message,
    );

    // Parallel channel to the WhatsApp message, not a replacement — a
    // merchant who misses/loses that chat still has the full request in
    // their inbox. Fire-and-forget: an email hiccup must not fail a
    // checkout-start request that already succeeded (the hold is real
    // regardless of whether this lands).
    if (store?.storeEmail) {
      void this.bookingRequestAdminEmail
        .sendBookingRequestAdminEmail({
          toEmail: store.storeEmail,
          appointmentId: appointment.id,
          serviceName: service.name,
          startAt: (appointment.startAt as Date).toISOString(),
          guestName: dto.guestName,
          guestEmail: dto.guestEmail,
          guestPhone: dto.guestPhone,
          priceMinor: appointment.priceMinor as number | null,
          currency: appointment.currency,
          addons: selectedAddons.length ? selectedAddons : undefined,
          customerNote: dto.customerNote,
          storeName: store?.name,
        })
        .catch((err) =>
          console.error('Failed to send booking request admin email:', err),
        );
    }

    return {
      appointmentId: appointment.id,
      whatsappUrl,
    };
  }

  // Releases abandoned holds — a 'pending' appointment whose holdExpiresAt
  // has passed and the merchant never confirmed it. Cancelling rather than
  // deleting keeps the row as a record and — critically — removes it from
  // the no_overlapping_appointments EXCLUDE constraint's WHERE
  // (status IN ('pending','confirmed')) predicate, freeing the slot.
  async sweepExpiredHolds(): Promise<number> {
    const expired = await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: 'Booking hold expired before confirmation',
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
