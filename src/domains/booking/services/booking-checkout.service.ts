import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { and, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  services,
  appointments,
  serviceAddons,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { AppointmentsService } from 'src/domains/booking/services/appointments.service';
import { BookingResourcesService } from 'src/domains/booking/services/booking-resources.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { buildWhatsAppCheckoutUrl } from 'src/domains/commerce/checkout/helpers/whatsapp-message.helper';
import { BookingRequestAdminNotificationService } from 'src/domains/notification/email/services/booking-request-admin.service';
import { StartBookingCheckoutInput } from '../input/start-booking-checkout.type';
import { storeUsesPayToBookTheme } from './booking-payment-mode';
import { AppointmentOrdersService } from 'src/domains/commerce/orders/appointment-orders.service';

// Emergency kill switch, independent of the plan-feature gate — a plan
// gate can't be flipped off without downgrading a customer's plan, so
// this is the actual "disable without a rollback" mechanism. Matches the
// boolean-string env var convention already used in this codebase (e.g.
// ALLOW_LOCALHOST).
function bookingCheckoutEnabled(): boolean {
  return process.env.BOOKING_CHECKOUT_ENABLED !== 'false';
}

// Storefront bookings auto-confirm (payment/deposits are settled offline),
// so they no longer set holdExpiresAt and this TTL doesn't apply to them.
// Kept because create() still takes it, and it remains the bound for any
// caller that does create a payment-pending hold — sweepExpiredHolds below
// releases those.
const HOLD_TTL_MINUTES = 24 * 60;

@Injectable()
export class BookingCheckoutService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly appointments: AppointmentsService,
    private readonly resources: BookingResourcesService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly stores: StoresService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly bookingRequestAdminEmail: BookingRequestAdminNotificationService,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly appointmentOrders: AppointmentOrdersService,
  ) {}

  private async assertEnabled(companyId: string, storeId: string) {
    if (!bookingCheckoutEnabled()) {
      throw new BadRequestException(
        'Booking checkout is temporarily unavailable',
      );
    }

    // Bookings are per store: a store that doesn't take them (or whose
    // merchant turned them off) takes none online, so nothing arrives
    // that its admin wouldn't show.
    // Read fresh, not through the store cache: a cached row from before
    // this column existed would read as off.
    const [store] = await this.db
      .select({ bookingsEnabled: stores.bookingsEnabled })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    if (store?.bookingsEnabled !== true) {
      throw new BadRequestException(
        'Online booking is not available for this store',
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
   * How a booking theme's guest can secure a booking at this store: the
   * methods it has turned on for product checkout, minus cash (pay-later).
   */
  async bookingMethods(companyId: string, storeId: string) {
    const { methods } = await this.paymentMethods.getCheckoutMethods(
      companyId,
      storeId,
    );
    const bank = methods.find((m: any) => m.method === 'bank_transfer') as any;
    return {
      paystack: methods.some(
        (m: any) => m.method === 'gateway' && m.provider === 'paystack',
      ),
      // Offered only with an account to pay into.
      bankTransfer: bank?.bankDetails?.accountNumber
        ? (bank.bankDetails as {
            accountName?: string | null;
            accountNumber: string;
            bankName?: string | null;
            sortCode?: string | null;
            instructions?: string | null;
            requireProof?: boolean | null;
          })
        : null,
      whatsapp: methods.some((m: any) => m.method === 'whatsapp'),
    };
  }

  /**
   * Whether this store takes payment to book: it's on a booking theme and
   * offers a way to secure a booking (Paystack, bank transfer or WhatsApp).
   * A booking-theme store with none of them keeps instant booking rather
   * than being unable to take any.
   */
  async takesPaymentToBook(companyId: string, storeId: string) {
    if (!(await storeUsesPayToBookTheme(this.db, companyId, storeId))) {
      return false;
    }
    const m = await this.bookingMethods(companyId, storeId);
    return m.paystack || !!m.bankTransfer || m.whatsapp;
  }

  /** Refuses instant (unpaid) booking for a store that takes payment. */
  async assertInstantBookingAllowed(companyId: string, storeId: string) {
    if (await this.takesPaymentToBook(companyId, storeId)) {
      throw new BadRequestException(
        'This store takes payment to book. Choose a time and pay to confirm it.',
      );
    }
  }

  /**
   * Books the slot outright — creates a 'confirmed' appointment (see
   * AppointmentsService.create's requiresPayment param) and emails the guest
   * a confirmation. Payment and deposits are settled offline, directly with
   * the merchant, so nothing blocks confirmation.
   *
   * Returns an optional WhatsApp deep link for follow-up questions; it is
   * null when the store has no WhatsApp number configured. No order or
   * payment record is created here — if the merchant wants one, they create
   * it manually from the admin dashboard once payment is settled.
   */
  async start(
    companyId: string,
    dto: StartBookingCheckoutInput,
    ip?: string,
    // Set by BookingPaymentsService. holdMinutes: hold the slot as
    // 'pending' for this long while the guest pays, instead of confirming
    // it now (the merchant hears once it's paid). approval: a booking
    // request the merchant accepts or declines (book by WhatsApp).
    opts: { holdMinutes?: number; approval?: boolean } = {},
  ) {
    await this.assertEnabled(companyId, dto.storeId);
    const holding = !!opts.holdMinutes;
    const requesting = !!opts.approval;
    if (!holding && !requesting) {
      await this.assertInstantBookingAllowed(companyId, dto.storeId);
    }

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

    // No longer fatal. WhatsApp is an optional follow-up channel now that
    // booking auto-confirms — a store without a configured number simply
    // gets no deep link, and the guest relies on the confirmation email.
    // Previously this threw, which would block booking outright for any
    // store that hadn't set up WhatsApp.

    // Email verification is no longer part of the storefront booking flow.
    // It was the only step that forced the guest out of the page to fetch a
    // code, and abandoning mid-verification lost the whole booking. Since no
    // payment is taken here (deposits are settled offline), there is nothing
    // for a verified address to protect — the merchant confirms or cancels
    // from the admin, and reachability is proven by the confirmation email
    // and the optional WhatsApp follow-up.
    //
    // The send-verification / verify-email endpoints and
    // BookingEmailVerificationService are intentionally left in place for
    // reuse; they are simply not a precondition of checkout.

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
            requiresText: serviceAddons.requiresText,
            textLabel: serviceAddons.textLabel,
            requiresAddonId: serviceAddons.requiresAddonId,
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

    // A dependent addon (e.g. "Croydon Transportation") can only be booked
    // alongside the addon it requires (e.g. "Home service charge") — the
    // storefront UI hides dependents until their requirement is checked,
    // but re-validated here since addonIds is client-supplied.
    for (const addon of selectedAddons) {
      if (!addon.requiresAddonId) continue;
      if (!addonIds.includes(addon.requiresAddonId)) {
        throw new BadRequestException(
          `"${addon.name}" requires another add-on to be selected as well`,
        );
      }
    }

    // Any addon flagged requiresText must have a non-empty guest response —
    // re-validated server-side rather than trusting the client sent one.
    const addonResponses: Record<string, string> = {};
    for (const addon of selectedAddons) {
      if (!addon.requiresText) continue;
      const response = dto.addonResponses?.[addon.id]?.trim();
      if (!response) {
        throw new BadRequestException(
          `Please provide a response for "${addon.name}"`,
        );
      }
      addonResponses[addon.id] = response;
    }

    // Book the slot. AppointmentsService.create already does resource
    // auto-selection and the EXCLUDE-constraint conflict handling (throws
    // ConflictException if the slot was just taken) — reused as-is. The
    // EXCLUDE predicate covers status IN ('pending','confirmed'), so a
    // confirmed booking is exactly as race-free as the old hold was.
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
        addonsTotalMinor: selectedAddons.reduce(
          (sum, a) => sum + a.priceMinor,
          0,
        ),
        metadata: selectedAddons.length
          ? {
              addons: selectedAddons.map(({ id, name, priceMinor }) => ({
                id,
                name,
                priceMinor,
              })),
              ...(Object.keys(addonResponses).length ? { addonResponses } : {}),
            }
          : undefined,
      },
      ip,
      undefined, // createdByUserId — storefront booking, no acting admin
      // Auto-confirm. Payment and deposits are handled offline, so there is
      // nothing to wait for: publishing availability is the merchant's
      // consent to be booked in those slots. Passing false also means no
      // holdExpiresAt is set, so sweepExpiredHolds can no longer cancel a
      // real booking, and AppointmentsService.create fires the guest
      // confirmation email on the transition into 'confirmed'.
      holding, // requiresPayment: a hold while the guest pays
      opts.holdMinutes ?? HOLD_TTL_MINUTES,
      !holding, // checkApprovalSetting: payment stands in for approval
      requesting, // forceApproval: book by WhatsApp
    );

    const [store, resource] = await Promise.all([
      this.stores.getStoreById(companyId, dto.storeId).catch(() => null),
      this.resources
        .findByIdOrThrow(companyId, appointment.resourceId)
        .catch(() => null),
    ]);

    const formatMoney = (amountMinor: number, currency: string) =>
      new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
        amountMinor / 100,
      );

    const priceMajor = ((appointment.priceMinor as number) ?? 0) / 100;

    // Human-readable, in the store's locale — a raw ISO timestamp in a
    // WhatsApp message is unreadable to a guest. Timezone is named rather
    // than assumed so "10:00" is never ambiguous; rendered in the
    // resource's own timezone (falls back to the runtime default only if
    // the resource lookup fails).
    const bookedFor = new Intl.DateTimeFormat(store?.defaultLocale || 'en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
      ...(resource?.timezone ? { timeZone: resource.timezone } : {}),
    }).format(appointment.startAt as Date);

    const message = [
      `Hello! I'd like to book ${service.name} at ${store?.name ?? 'your store'}`,
      `Booked for: ${bookedFor}`,
      priceMajor
        ? `Price: ${new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency: appointment.currency,
          }).format(priceMajor)}`
        : null,
      selectedAddons.length
        ? [
            'Add-ons:',
            ...selectedAddons.map((a) => {
              const line = `- ${a.name} (${formatMoney(a.priceMinor, appointment.currency)})`;
              return addonResponses[a.id]
                ? `${line}: ${addonResponses[a.id]}`
                : line;
            }),
          ].join('\n')
        : null,
      `Name: ${dto.guestName}`,
    ]
      .filter(Boolean)
      .join('\n');

    const whatsappUrl = whatsappMerchantNumber
      ? buildWhatsAppCheckoutUrl(whatsappMerchantNumber, message)
      : null;

    // The merchant's notification that a confirmed booking has landed —
    // no approval is required of them (see the auto-confirm note above).
    // Fire-and-forget: an email hiccup must not fail a booking that has
    // already committed. Skipped when the appointment came back as an
    // approval request — AppointmentsService.create already sent the
    // merchant their own (accept/decline) notification for that case.
    if (!appointment.requiresApproval && !holding) {
      // The store's email and everyone on its list who wants booking emails.
      void (async () => {
        const recipients = await this.notificationPrefs.storeEmailRecipients(
          dto.storeId,
          'bookings',
        );
        for (const toEmail of recipients) {
          await this.bookingRequestAdminEmail.sendBookingRequestAdminEmail({
            toEmail,
            appointmentId: appointment.id,
            serviceName: service.name,
            startAt: (appointment.startAt as Date).toISOString(),
            guestName: dto.guestName,
            guestEmail: dto.guestEmail,
            guestPhone: dto.guestPhone,
            priceMinor: appointment.priceMinor as number | null,
            currency: appointment.currency,
            addons: selectedAddons.length
              ? selectedAddons.map((a) => ({
                  name: a.name,
                  priceMinor: a.priceMinor,
                  response: addonResponses[a.id],
                }))
              : undefined,
            customerNote: dto.customerNote,
            storeName: store?.name,
            timezone: resource?.timezone,
          });
        }
      })().catch((err) =>
        console.error('Failed to send booking request admin email:', err),
      );
    }

    return {
      appointmentId: appointment.id,
      whatsappUrl,
      appointment,
      addonsTotalMinor: selectedAddons.reduce(
        (sum, a) => sum + a.priceMinor,
        0,
      ),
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
          eq(appointments.requiresApproval, false),
          isNull(appointments.orderId),
          lt(appointments.holdExpiresAt, new Date()),
        ),
      )
      .returning({ id: appointments.id })
      .execute();

    // Approval requests the merchant never acted on — a distinct reason
    // from a payment hold, since nothing was ever expected of the guest
    // here; it was the merchant who didn't respond in time. Cancelled
    // (not deleted) for the same EXCLUDE-constraint reason as above.
    const expiredApprovals = await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason:
          'Booking request expired — the merchant did not respond in time',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.status, 'pending'),
          eq(appointments.requiresApproval, true),
          lt(appointments.holdExpiresAt, new Date()),
        ),
      )
      .returning({ id: appointments.id })
      .execute();

    // Bank-transfer holds whose money never came: they already have an
    // order (for the proof upload), so the sweep above passes them by.
    // Proof uploaded clears holdExpiresAt, so only bookings nobody paid
    // for reach here. Each one's order goes with it.
    const expiredTransfers = await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: 'Booking hold expired before the transfer arrived',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.status, 'pending'),
          eq(appointments.requiresApproval, false),
          isNotNull(appointments.orderId),
          eq(appointments.paymentStatus, 'pending'),
          lt(appointments.holdExpiresAt, new Date()),
        ),
      )
      .returning({
        id: appointments.id,
        companyId: appointments.companyId,
        orderId: appointments.orderId,
      })
      .execute();

    for (const t of expiredTransfers) {
      if (!t.orderId) continue;
      await this.appointmentOrders
        .cancelUnpaidBookingOrder(this.db as any, t.companyId, t.orderId)
        .catch((err) =>
          console.error(
            `Couldn't cancel the order of lapsed booking ${t.id}:`,
            err,
          ),
        );
    }

    return expired.length + expiredApprovals.length + expiredTransfers.length;
  }
}
