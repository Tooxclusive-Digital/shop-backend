import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { and, eq, gte, lt } from 'drizzle-orm';
import { addMinutes } from 'date-fns';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { appointments, services } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateAppointmentInput } from '../input/create-appointment.type';
import { UpdateAppointmentStatusInput } from '../input/update-appointment-status.type';
import { UpdateAppointmentPaymentStatusInput } from '../input/update-appointment-payment-status.type';
import { BookingResourcesService } from './booking-resources.service';
import { AvailabilitySlotsService } from './availability-slots.service';
import type { RescheduleAppointmentInput } from '../input/reschedule-appointment.type';
import { BookingConfirmedNotificationService } from 'src/domains/notification/email/services/booking-confirmed.service';
import { BookingCancelledNotificationService } from 'src/domains/notification/email/services/booking-cancelled.service';
import { DepositReceivedNotificationService } from 'src/domains/notification/email/services/deposit-received.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { GoogleCalendarSyncService } from 'src/domains/integration/google-calendar/google-calendar-sync.service';
import { PaymentMethodsService } from 'src/domains/billing/payment/services/payment-methods.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { AppointmentOrdersService } from 'src/domains/commerce/orders/appointment-orders.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { BookingRequestReceivedNotificationService } from 'src/domains/notification/email/services/booking-request-received.service';
import { BookingRequestAdminNotificationService } from 'src/domains/notification/email/services/booking-request-admin.service';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';

// Postgres error code for an EXCLUDE constraint violation (distinct from
// 23505 unique_violation) — this is what fires when two bookings race for
// the same resource/time and the "no_overlapping_appointments" constraint
// (see the hand-written migration SQL) rejects the second insert.
const EXCLUSION_VIOLATION = '23P01';

// How long a payment-pending hold (requiresPayment) reserves the slot
// before the sweeper releases it. Deliberately much shorter than the
// cart/checkout TTL (24h) — a booking slot is scarce and specific, unlike
// a cart, so an abandoned payment shouldn't block a real customer from
// booking that same time for a full day. 30 minutes covers a normal
// checkout/payment flow including a slow gateway redirect.
const HOLD_TTL_MINUTES = 30;

// Per-store opt-in: merchant must accept/decline a booking before the
// guest is asked to pay. Stored via CompanySettingsService rather than a
// dedicated table — this is a single boolean, the same pattern as
// billing.invoicing_enabled.
export const REQUIRE_MERCHANT_APPROVAL_SETTING_KEY =
  'booking.require_merchant_approval';

// An approval request holds the slot much longer than a payment hold —
// the merchant needs to actually notice and act on it (may be checking a
// calendar once a day), not just complete a checkout flow in one sitting.
const APPROVAL_HOLD_TTL_MINUTES = 60 * 24; // 24 hours

@Injectable()
export class AppointmentsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly resourcesService: BookingResourcesService,
    private readonly availability: AvailabilitySlotsService,
    private readonly bookingConfirmedEmail: BookingConfirmedNotificationService,
    private readonly bookingCancelledEmail: BookingCancelledNotificationService,
    private readonly depositReceivedEmail: DepositReceivedNotificationService,
    private readonly stores: StoresService,
    private readonly googleCalendarSync: GoogleCalendarSyncService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly paymentService: PaymentService,
    private readonly appointmentOrders: AppointmentOrdersService,
    private readonly companySettings: CompanySettingsService,
    private readonly bookingRequestReceivedEmail: BookingRequestReceivedNotificationService,
    private readonly bookingRequestAdminEmail: BookingRequestAdminNotificationService,
    private readonly adminCustomers: AdminCustomersService,
    private readonly notifications: NotificationsService,
    private readonly notificationPrefs: NotificationPreferencesService,
  ) {}

  // ----------------- Helpers -----------------

  async findByIdOrThrow(companyId: string, appointmentId: string) {
    const row = await this.db.query.appointments.findFirst({
      where: and(
        eq(appointments.companyId, companyId),
        eq(appointments.id, appointmentId),
      ),
    });

    if (!row) throw new NotFoundException('Appointment not found');
    return row;
  }

  // Only surfaced in the guest confirmation email when bank transfer is
  // actually enabled for the store — getCheckoutMethods is the same
  // storefront-safe lookup used at checkout, so this never leaks secrets.
  private async getBankTransferDetails(companyId: string, storeId: string) {
    try {
      const { methods } = await this.paymentMethods.getCheckoutMethods(
        companyId,
        storeId,
      );
      const bankTransfer = methods.find(
        (m: any) => m.method === 'bank_transfer',
      ) as { bankDetails?: unknown } | undefined;
      return bankTransfer?.bankDetails ?? null;
    } catch {
      return null;
    }
  }

  private isExclusionViolation(err: any) {
    return err?.code === EXCLUSION_VIOLATION;
  }

  // ----------------- Read -----------------

  async list(
    companyId: string,
    storeId: string,
    opts?: {
      resourceId?: string;
      status?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const clauses = [
      eq(appointments.companyId, companyId),
      eq(appointments.storeId, storeId),
    ];

    if (opts?.resourceId)
      clauses.push(eq(appointments.resourceId, opts.resourceId));
    if (opts?.status) clauses.push(eq(appointments.status, opts.status as any));
    if (opts?.from) clauses.push(gte(appointments.startAt, opts.from));
    if (opts?.to) clauses.push(lt(appointments.startAt, opts.to));

    return this.db
      .select()
      .from(appointments)
      .where(and(...clauses))
      .orderBy(appointments.startAt)
      .execute();
  }

  async getById(companyId: string, appointmentId: string) {
    return this.findByIdOrThrow(companyId, appointmentId);
  }

  // ----------------- Create -----------------

  // Auto-confirms on success unless requiresPayment or a store-level
  // merchant-approval opt-in applies — otherwise a slot that passes the
  // availability check and doesn't collide at insert time (guarded by the
  // DB EXCLUDE constraint) is booked immediately.
  async create(
    companyId: string,
    storeId: string,
    dto: CreateAppointmentInput,
    ip?: string,
    // Set when a staff member books on a customer's behalf (admin flow).
    // Storefront bookings are genuinely anonymous — there's no user to
    // attribute the audit entry to, so it's skipped rather than writing a
    // fake id (previously 'guest', which crashed since userId is a real
    // uuid FK).
    createdByUserId?: string,
    // Set by booking-checkout when this appointment is a payment hold —
    // inserted as 'pending' instead of auto-confirming, since nothing has
    // been paid yet. The row itself IS the hold: the DB EXCLUDE
    // constraint already covers status IN ('pending','confirmed'), so a
    // held slot is exactly as race-free as a confirmed one — no separate
    // application-level lock needed. Existing callers (admin manual
    // booking, current storefront flow) pass nothing and keep today's
    // immediate-confirm behavior byte-identical.
    requiresPayment?: boolean,
    // Overrides HOLD_TTL_MINUTES — bank transfer/WhatsApp payments aren't
    // instant, so a hold started for one of those needs much longer than
    // a gateway hold to realistically survive until payment lands.
    holdTtlMinutes?: number,
    // Set true by storefront-facing callers only (plain create + booking
    // checkout) — admin's own manual-booking call site never passes this,
    // since a merchant approving their own booking makes no sense. When
    // true AND the store has opted into booking.require_merchant_approval,
    // the row goes into the same 'pending'/holdExpiresAt shape as a
    // payment hold (reusing the sweeper and the overlap guard) but marked
    // requiresApproval so the admin UI knows to show Confirm/Decline
    // rather than nothing, and the sweep/guest copy differ accordingly.
    checkApprovalSetting?: boolean,
    // A booking request the merchant accepts or declines, whatever the
    // store's approval setting: the booking themes' "book by WhatsApp".
    forceApproval?: boolean,
  ) {
    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, storeId),
        eq(services.id, dto.serviceId),
      ),
    });

    if (!service) throw new NotFoundException('Service not found');
    if (!service.isActive)
      throw new BadRequestException('Service is not available');

    const partySize = dto.partySize ?? 1;
    if (partySize > service.maxPartySize) {
      throw new BadRequestException(
        `partySize exceeds this service's maximum of ${service.maxPartySize}`,
      );
    }

    let resourceId = dto.resourceId;
    if (!resourceId) {
      const capable = await this.resourcesService.listCapableOfService(
        companyId,
        storeId,
        dto.serviceId,
      );
      if (!capable.length) {
        throw new BadRequestException(
          'No staff available to perform this service',
        );
      }
      resourceId = capable[0]; // single-resource stores: the only option
    }

    const startAt = new Date(dto.startAt);
    if (Number.isNaN(startAt.getTime())) {
      throw new BadRequestException('Invalid startAt');
    }

    const totalMinutes =
      service.durationMinutes +
      service.bufferBeforeMinutes +
      service.bufferAfterMinutes;
    // startAt from the client is the customer-facing (post-buffer) start;
    // block out the full buffered window internally.
    const blockStart = addMinutes(startAt, -service.bufferBeforeMinutes);
    const blockEnd = addMinutes(blockStart, totalMinutes);
    const endAt = addMinutes(startAt, service.durationMinutes);

    const priceMinor = service.priceMinor;
    const depositPercent = service.depositPercent ?? null;
    // Deposit is a % of the full booking total (service + selected
    // add-ons), not just the service — appointments.priceMinor itself
    // stays service-only so line items elsewhere don't double-count.
    const bookingTotalMinor = (priceMinor ?? 0) + (dto.addonsTotalMinor ?? 0);
    const depositMinor =
      depositPercent && bookingTotalMinor
        ? Math.round((bookingTotalMinor * depositPercent) / 100)
        : null;

    const store = await this.stores.getStoreById(companyId, storeId);
    const currency = store.defaultCurrency ?? 'USD';

    // requiresPayment already forces a hold, so an approval check would be
    // redundant — payment must clear before there's anything to approve.
    const requiresApproval =
      (!!forceApproval && !requiresPayment) ||
      (!!checkApprovalSetting &&
        !requiresPayment &&
        !!(await this.companySettings.getSetting(
          companyId,
          REQUIRE_MERCHANT_APPROVAL_SETTING_KEY,
        )));

    // A guest booking still deserves a real customer record — otherwise a
    // repeat guest never accumulates history and never shows up in the
    // customer list. Only runs when the caller hasn't already resolved one
    // (an admin manually linking a booking to an existing customer keeps
    // that explicit link; nothing here overrides it).
    const customerId =
      dto.customerId ??
      (await this.adminCustomers
        .findOrCreateByEmail(companyId, storeId, {
          email: dto.guestEmail,
          guestName: dto.guestName,
          phone: dto.guestPhone,
        })
        .catch((err) => {
          console.error('Failed to find-or-create customer for booking:', err);
          return null;
        }));

    try {
      const [created] = await this.db
        .insert(appointments)
        .values({
          companyId,
          storeId,
          serviceId: dto.serviceId,
          resourceId,
          customerId,
          guestName: dto.guestName,
          guestEmail: dto.guestEmail,
          guestPhone: dto.guestPhone ?? null,
          startAt: blockStart,
          endAt: blockEnd,
          partySize,
          priceMinor,
          currency,
          depositPercent,
          depositMinor,
          paymentStatus: 'pending',
          status: requiresPayment || requiresApproval ? 'pending' : 'confirmed',
          source: dto.source ?? 'storefront',
          customerNote: dto.customerNote ?? null,
          holdExpiresAt:
            requiresPayment || requiresApproval
              ? addMinutes(
                  new Date(),
                  requiresApproval
                    ? APPROVAL_HOLD_TTL_MINUTES
                    : (holdTtlMinutes ?? HOLD_TTL_MINUTES),
                )
              : null,
          requiresApproval,
          ...(dto.metadata ? { metadata: dto.metadata } : {}),
        })
        .returning()
        .execute();

      await this.cache.bumpCompanyVersion(companyId);

      if (createdByUserId) {
        await this.audit.logAction({
          action: 'create',
          entity: 'appointment',
          entityId: created.id,
          userId: createdByUserId,
          ipAddress: ip,
          details: requiresPayment
            ? 'Created appointment hold (awaiting payment)'
            : requiresApproval
              ? 'Created appointment request (awaiting merchant approval)'
              : 'Created appointment',
          changes: { companyId, storeId, serviceId: dto.serviceId, resourceId },
        });
      }

      // The calendar invite is deliberately NOT sent here. It carries the
      // merchant's address, and a booking is only reserved until the
      // deposit clears — sending it at creation gives out the address for
      // an appointment that may never be paid for. It fires from the
      // deposit-succeeded branch below instead, where the slot is
      // genuinely locked.

      // An appointment created straight into 'confirmed' (storefront booking
      // with payment handled offline) never passes through updateStatus, so
      // it would otherwise get no guest confirmation at all. Holds are
      // excluded: a 'pending' row isn't a booking yet, and its confirmation
      // fires from updateStatus when the merchant confirms it.
      // Fire-and-forget for the same reason as the calendar push above.
      if (!requiresPayment && !requiresApproval) {
        void (async () => {
          const [service, store, resource, bankDetails] = await Promise.all([
            this.db.query.services.findFirst({
              where: and(
                eq(services.companyId, companyId),
                eq(services.id, created.serviceId),
              ),
            }),
            this.stores.getStoreById(companyId, storeId).catch(() => null),
            this.resourcesService
              .findByIdOrThrow(companyId, resourceId)
              .catch(() => null),
            this.getBankTransferDetails(companyId, storeId),
          ]);

          const meta = (created.metadata ?? {}) as {
            addons?: { id?: string; name: string; priceMinor: number }[];
            addonResponses?: Record<string, string>;
          };
          const addonsWithResponses = meta.addons?.map((a) => ({
            name: a.name,
            priceMinor: a.priceMinor,
            response: a.id ? meta.addonResponses?.[a.id] : undefined,
          }));

          await this.bookingConfirmedEmail
            .sendBookingConfirmedEmail({
              toEmail: created.guestEmail,
              companyId,
              storeId,
              appointmentId: created.id,
              serviceName: service?.name ?? 'your service',
              startAt: startAt.toISOString(),
              endAt: endAt.toISOString(),
              guestName: created.guestName,
              storeName: store?.name,
              durationMinutes: service?.durationMinutes ?? null,
              locale: store?.defaultLocale ?? null,
              // Falls back to Intl.DateTimeFormat's own default (the
              // server's runtime tz) only if neither exists — resources
              // default to 'Europe/London' and companies default to
              // 'UTC', so this should always resolve in practice.
              timezone: resource?.timezone ?? null,
              priceMinor: created.priceMinor as number | null,
              currency: created.currency,
              depositPercent: created.depositPercent as number | null,
              depositMinor: created.depositMinor as number | null,
              addons: addonsWithResponses,
              bankDetails: bankDetails as any,
              contactEmail: store?.storeEmail ?? null,
              // Short, quotable handle rather than the full UUID.
              reference: created.id.slice(0, 8).toUpperCase(),
            })
            .catch((err) =>
              console.error('Failed to send booking confirmed email:', err),
            );

          this.notifications
            .create({
              companyId,
              storeId,
              type: 'new_booking',
              title: 'New booking',
              body: `${created.guestName} booked ${service?.name ?? 'a service'}`,
              data: { appointmentId: created.id },
              channel: 'both',
            })
            .catch(console.error);
        })();
      }

      // Approval-mode guest gets a distinct "request received" email
      // instead of a confirmation — nothing is booked yet, so telling
      // them it's confirmed would be wrong. The merchant's accept/decline
      // outcome fires later from updateStatus (accept reuses the existing
      // bookingConfirmedEmail branch; decline reuses sendCancellationEmail
      // via the ordinary cancel path).
      if (requiresApproval) {
        void (async () => {
          // Same resolution as the confirmed-email branch above — the
          // resource's timezone (falling back to the company's locale)
          // is what every other booking email renders start/end times
          // in, so this must match or the guest/merchant sees the wrong
          // time despite the row itself being correct.
          const resource = await this.resourcesService
            .findByIdOrThrow(companyId, resourceId)
            .catch(() => null);

          await this.bookingRequestReceivedEmail
            .sendBookingRequestReceivedEmail({
              toEmail: created.guestEmail,
              companyId,
              storeId,
              appointmentId: created.id,
              serviceName: service.name,
              startAt: startAt.toISOString(),
              endAt: endAt.toISOString(),
              guestName: created.guestName,
              storeName: store?.name,
              locale: store?.defaultLocale ?? null,
              timezone: resource?.timezone ?? null,
              contactEmail: store?.storeEmail ?? null,
              reference: created.id.slice(0, 8).toUpperCase(),
            })
            .catch((err) =>
              console.error(
                'Failed to send booking request received email:',
                err,
              ),
            );

          // The store's email and everyone on its list who wants booking
          // emails.
          const bookingRecipients = await this.notificationPrefs
            .storeEmailRecipients(storeId, 'bookings')
            .catch(() => (store?.storeEmail ? [store.storeEmail] : []));
          for (const toEmail of bookingRecipients) {
            const meta = (created.metadata ?? {}) as {
              addons?: { id?: string; name: string; priceMinor: number }[];
              addonResponses?: Record<string, string>;
            };
            await this.bookingRequestAdminEmail
              .sendBookingRequestAdminEmail({
                toEmail,
                appointmentId: created.id,
                serviceName: service.name,
                startAt: startAt.toISOString(),
                guestName: created.guestName,
                guestEmail: created.guestEmail,
                guestPhone: created.guestPhone,
                priceMinor: created.priceMinor as number | null,
                currency: created.currency,
                addons: meta.addons?.map((a) => ({
                  name: a.name,
                  priceMinor: a.priceMinor,
                  response: a.id ? meta.addonResponses?.[a.id] : undefined,
                })),
                customerNote: created.customerNote,
                storeName: store?.name,
                timezone: resource?.timezone ?? null,
                requiresApproval: true,
              })
              .catch((err) =>
                console.error(
                  'Failed to send booking request admin email:',
                  err,
                ),
              );
          }

          this.notifications
            .create({
              companyId,
              storeId,
              type: 'new_booking_request',
              title: 'New booking request',
              body: `${created.guestName} requested ${service.name} — needs your approval`,
              data: { appointmentId: created.id },
              channel: 'both',
            })
            .catch(console.error);
        })();
      }

      // Return the customer-facing (non-buffered) window, not the
      // internal buffered block, so the confirmation shown matches what
      // was actually offered as a slot.
      return { ...created, startAt, endAt };
    } catch (err) {
      if (this.isExclusionViolation(err)) {
        throw new ConflictException(
          'This time slot was just booked by someone else. Please choose another time.',
        );
      }
      throw err;
    }
  }

  // ----------------- Update status -----------------

  async updateStatus(
    companyId: string,
    appointmentId: string,
    dto: UpdateAppointmentStatusInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, appointmentId);

    if (existing.status === 'cancelled' || existing.status === 'completed') {
      throw new BadRequestException(
        `Cannot change status of a ${existing.status} appointment`,
      );
    }

    const isCancelling = dto.status === 'cancelled';
    const isCompleting = dto.status === 'completed';
    const isNoShow = dto.status === 'no_show';

    // The work is done, so the money side follows from it rather than
    // waiting on the merchant to go and repeat the outcome in Orders.
    // Inside the same transaction as the status write, deliberately: if
    // the settlement fails, the completion must fail with it, or a
    // merchant is left with an appointment that says paid and an order
    // that says otherwise. (Contrast the emails below, which are
    // fire-and-forget precisely because they must not undo a committed
    // status change.)
    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(appointments)
        .set({
          status: dto.status,
          internalNote:
            dto.internalNote !== undefined
              ? dto.internalNote
              : existing.internalNote,
          cancelledAt: isCancelling ? new Date() : existing.cancelledAt,
          cancellationReason: isCancelling
            ? (dto.cancellationReason ?? existing.cancellationReason)
            : existing.cancellationReason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(appointments.companyId, companyId),
            eq(appointments.id, appointmentId),
          ),
        )
        .returning()
        .execute();

      if (!row) throw new NotFoundException('Appointment not found');

      if (isCompleting) {
        await this.settleCompletedAppointment(tx, companyId, row, user, ip);
      } else if (isNoShow) {
        await this.settleNoShowAppointment(tx, companyId, row, dto, user, ip);
      }

      return row;
    });

    await this.cache.bumpCompanyVersion(companyId);

    // Fire-and-forget — see create() for why this never blocks/throws
    // into the caller. Cancel removes the Google event entirely; any
    // other status change just keeps it in sync (title/time may not have
    // changed, but this is cheap and keeps the sync logic in one place
    // rather than special-casing which status changes matter).
    if (isCancelling) {
      void this.googleCalendarSync
        .pushAppointmentCancelled(companyId, updated.storeId, appointmentId)
        .catch((err) =>
          console.error(
            'Failed to remove appointment from Google Calendar:',
            err,
          ),
        );

      // The guest previously got no notification at all on a
      // merchant-initiated cancellation — the cancellationReason was
      // stored on the row but never left it. Fire-and-forget for the
      // same reason as the confirmation email: an email hiccup must not
      // affect the status change that already committed.
      void this.sendCancellationEmail(companyId, updated).catch((err) =>
        console.error('Failed to send booking cancelled email:', err),
      );
    } else {
      void this.googleCalendarSync
        .pushAppointmentUpdated(companyId, updated.storeId, appointmentId)
        .catch((err) =>
          console.error(
            'Failed to sync appointment update to Google Calendar:',
            err,
          ),
        );
    }

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'appointment',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: `Appointment status changed to ${dto.status}`,
        changes: { before: existing.status, after: dto.status },
      });
    }

    // Only on the transition INTO 'confirmed' — not a no-op re-save of an
    // already-confirmed appointment. The guest's only confirmation today
    // comes from whoever the merchant tells them over WhatsApp, so this is
    // the one automated "you're booked" signal they get. Never throws: an
    // email hiccup must not affect the status change that already committed.
    if (dto.status === 'confirmed' && existing.status !== 'confirmed') {
      void (async () => {
        // What's been paid already: online to book, or a recorded deposit.
        const paidMinor = updated.orderId
          ? await this.appointmentOrders
              .getOutstandingMinor(this.db, companyId, updated.orderId)
              .then((r) => r.paidMinor)
              .catch(() => 0)
          : 0;
        const [service, store, resource, bankDetails] = await Promise.all([
          this.db.query.services.findFirst({
            where: and(
              eq(services.companyId, companyId),
              eq(services.id, updated.serviceId),
            ),
          }),
          this.stores
            .getStoreById(companyId, updated.storeId)
            .catch(() => null),
          this.resourcesService
            .findByIdOrThrow(companyId, updated.resourceId)
            .catch(() => null),
          this.getBankTransferDetails(companyId, updated.storeId),
        ]);

        const meta = (updated.metadata ?? {}) as {
          addons?: { id?: string; name: string; priceMinor: number }[];
          addonResponses?: Record<string, string>;
        };
        const addonsWithResponses = meta.addons?.map((a) => ({
          name: a.name,
          priceMinor: a.priceMinor,
          response: a.id ? meta.addonResponses?.[a.id] : undefined,
        }));

        await this.bookingConfirmedEmail
          .sendBookingConfirmedEmail({
            toEmail: updated.guestEmail,
            companyId,
            storeId: updated.storeId,
            appointmentId: updated.id,
            serviceName: service?.name ?? 'your service',
            startAt: (updated.startAt as Date).toISOString(),
            endAt: (updated.endAt as Date).toISOString(),
            guestName: updated.guestName,
            storeName: store?.name,
            durationMinutes: service?.durationMinutes ?? null,
            locale: store?.defaultLocale ?? null,
            timezone: resource?.timezone ?? null,
            priceMinor: updated.priceMinor as number | null,
            currency: updated.currency,
            depositPercent: updated.depositPercent as number | null,
            depositMinor: updated.depositMinor as number | null,
            paidMinor,
            addons: addonsWithResponses,
            bankDetails: bankDetails as any,
            contactEmail: store?.storeEmail ?? null,
            reference: updated.id.slice(0, 8).toUpperCase(),
          })
          .catch((err) =>
            console.error('Failed to send booking confirmed email:', err),
          );
      })();
    }

    return updated;
  }

  /**
   * Closes out the money side of a completed appointment: the balance is
   * recorded as settled and the order is fulfilled.
   *
   * Recording the balance automatically assumes the guest paid at the
   * appointment, which is the normal case for the businesses that take
   * deposits — a salon, a clinic, a trade. The payment carries a note
   * saying so, so a merchant who completed something early can find it
   * and reverse it.
   *
   * Order matters: recordOrderPayment only accepts an order in
   * pending_payment/pending_whatsapp/draft, so the balance has to land
   * BEFORE the order is fulfilled, not after.
   */
  private async settleCompletedAppointment(
    tx: any,
    companyId: string,
    appointment: typeof appointments.$inferSelect,
    user?: User,
    ip?: string,
  ) {
    // Nothing was ever chargeable — an appointment with no price and no
    // deposit has no order and needs none.
    const hasMoney =
      Number(appointment.priceMinor ?? 0) > 0 ||
      Number(appointment.depositMinor ?? 0) > 0;
    if (!hasMoney && !appointment.orderId) return;

    if (!user?.id) {
      throw new BadRequestException(
        'A staff user is required to complete a paid appointment',
      );
    }

    const { orderId } = await this.appointmentOrders.ensureOrderForAppointment(
      tx,
      companyId,
      appointment.id,
      user,
      ip,
    );

    const { outstandingMinor } =
      await this.appointmentOrders.getOutstandingMinor(tx, companyId, orderId);

    if (outstandingMinor > 0) {
      await this.paymentService.recordOrderPayment(
        {
          orderId,
          amount: outstandingMinor / 100,
          currency: appointment.currency,
          method: 'other',
          reference: null,
          note: 'Balance collected on completion',
        },
        companyId,
        user.id,
        { tx },
      );
    }

    await this.appointmentOrders.fulfilServiceOrder(
      tx,
      companyId,
      orderId,
      user,
      ip,
      'Appointment completed — service delivered',
    );

    // The cached rollup on the appointment row, kept in step with the
    // ledger it summarises (see appointments.schema.ts on paymentStatus).
    await tx
      .update(appointments)
      .set({ paymentStatus: 'succeeded', updatedAt: new Date() })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointment.id),
        ),
      )
      .execute();
  }

  /**
   * Closes out the order behind a no-show.
   *
   * Whether the deposit was refunded is not derivable — the money moved
   * outside the system, if it moved at all — so the merchant is asked,
   * and a no-show on a deposit-taking appointment is refused without an
   * answer rather than guessing one.
   */
  private async settleNoShowAppointment(
    tx: any,
    companyId: string,
    appointment: typeof appointments.$inferSelect,
    dto: UpdateAppointmentStatusInput,
    user?: User,
    ip?: string,
  ) {
    // No order means no money ever landed: nothing to close out.
    if (!appointment.orderId) return;

    const { paidMinor } = await this.appointmentOrders.getOutstandingMinor(
      tx,
      companyId,
      appointment.orderId,
    );

    if (paidMinor > 0 && dto.depositRefunded === undefined) {
      throw new BadRequestException(
        `This booking has ${(paidMinor / 100).toFixed(2)} ${appointment.currency} paid. ` +
          'Say whether it was refunded before marking the guest as a no-show.',
      );
    }

    await this.appointmentOrders.closeNoShowOrder(
      tx,
      companyId,
      appointment.orderId,
      dto.depositRefunded === true,
      user,
      ip,
    );
  }

  /**
   * Sends the guest their cancellation notice — shared by updateStatus
   * (merchant cancels) and cancelByGuest (guest cancels their own
   * booking). Not fire-and-forget itself; callers wrap it so an email
   * failure never affects the already-committed status change.
   */
  private async sendCancellationEmail(
    companyId: string,
    appointment: typeof appointments.$inferSelect,
  ) {
    const [service, store, resource] = await Promise.all([
      this.db.query.services.findFirst({
        where: and(
          eq(services.companyId, companyId),
          eq(services.id, appointment.serviceId),
        ),
      }),
      this.stores
        .getStoreById(companyId, appointment.storeId)
        .catch(() => null),
      this.resourcesService
        .findByIdOrThrow(companyId, appointment.resourceId)
        .catch(() => null),
    ]);

    await this.bookingCancelledEmail.sendBookingCancelledEmail({
      toEmail: appointment.guestEmail,
      companyId,
      storeId: appointment.storeId,
      appointmentId: appointment.id,
      serviceName: service?.name ?? 'your service',
      startAt: (appointment.startAt as Date).toISOString(),
      endAt: (appointment.endAt as Date).toISOString(),
      guestName: appointment.guestName,
      storeName: store?.name,
      locale: store?.defaultLocale ?? null,
      // Same resolution as every other booking email — omitting this
      // silently falls back to the server's runtime timezone instead of
      // the resource's, showing the wrong start/end time to the guest.
      timezone: resource?.timezone ?? null,
      cancellationReason: appointment.cancellationReason,
      contactEmail: store?.storeEmail ?? null,
      reference: appointment.id.slice(0, 8).toUpperCase(),
    });
  }

  // ----------------- Update payment status -----------------
  // Separate from updateStatus deliberately — appointment lifecycle
  // (confirmed/cancelled/completed) and deposit payment status are two
  // independent dimensions on the same row (confirmed with deposit still
  // pending is a normal, common state), not a single state machine.
  async updatePaymentStatus(
    companyId: string,
    appointmentId: string,
    dto: UpdateAppointmentPaymentStatusInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, appointmentId);

    if (!existing.depositMinor) {
      throw new BadRequestException(
        'This appointment has no deposit to confirm',
      );
    }

    const isRecordingDeposit =
      dto.paymentStatus === 'succeeded' &&
      existing.paymentStatus !== 'succeeded';

    // Recording a deposit creates the order (first time only) and records
    // a real payment against it, in the same transaction as the
    // paymentStatus flag flip — see appointments.schema.ts's comment on
    // paymentStatus: it's a cached rollup, this is the write side of it.
    // A reversal, or any other transition, is still just the flag — v1
    // has no payment-reversal logic (see the plan's explicit scope note).
    const updated = await this.db.transaction(async (tx) => {
      let orderId = existing.orderId;

      if (isRecordingDeposit) {
        if (!user?.id) {
          throw new BadRequestException(
            'A staff user is required to record a deposit',
          );
        }

        const ensured = await this.appointmentOrders.ensureOrderForAppointment(
          tx,
          companyId,
          appointmentId,
          user,
          ip,
        );
        orderId = ensured.orderId;

        await this.paymentService.recordOrderPayment(
          {
            orderId,
            amount: (existing.depositMinor as number) / 100,
            currency: existing.currency,
            method: dto.method ?? 'other',
            reference: dto.reference ?? null,
            note: dto.note ?? 'Booking deposit',
          },
          companyId,
          user.id,
          { tx },
        );
      }

      const [row] = await tx
        .update(appointments)
        .set({
          paymentStatus: dto.paymentStatus,
          orderId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(appointments.companyId, companyId),
            eq(appointments.id, appointmentId),
          ),
        )
        .returning()
        .execute();

      return row;
    });

    if (!updated) throw new NotFoundException('Appointment not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'appointment',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: `Deposit payment status changed to ${dto.paymentStatus}`,
        changes: {
          before: existing.paymentStatus,
          after: dto.paymentStatus,
          orderId: updated.orderId,
        },
      });
    }

    // Only on the transition INTO 'succeeded' — a merchant reversing a
    // deposit, or re-confirming one that was already succeeded, shouldn't
    // re-notify the guest. Fire-and-forget: an email hiccup must not fail
    // a payment-status update that has already committed.
    if (
      dto.paymentStatus === 'succeeded' &&
      existing.paymentStatus !== 'succeeded'
    ) {
      void (async () => {
        const [service, store, resource] = await Promise.all([
          this.db.query.services.findFirst({
            where: and(
              eq(services.companyId, companyId),
              eq(services.id, updated.serviceId),
            ),
          }),
          this.stores
            .getStoreById(companyId, updated.storeId)
            .catch(() => null),
          // The staff member's timezone, as the other booking emails
          // use. Without it toLocaleString falls back to the server's
          // zone and a 14:00 booking is confirmed as 13:00.
          updated.resourceId
            ? this.resourcesService
                .findByIdOrThrow(companyId, updated.resourceId)
                .catch(() => null)
            : Promise.resolve(null),
        ]);

        const meta = (updated.metadata ?? {}) as {
          addons?: { priceMinor: number }[];
        };
        const addonsTotalMinor = (meta.addons ?? []).reduce(
          (sum, a) => sum + (a.priceMinor || 0),
          0,
        );
        const totalMinor = (updated.priceMinor ?? 0) + addonsTotalMinor;

        // The slot is paid for, so the address can go out. This is the
        // point the appointment is actually locked.
        void this.googleCalendarSync
          .pushAppointmentCreated(companyId, updated.storeId, updated.id)
          .catch((err) =>
            console.error(
              'Failed to push appointment to Google Calendar:',
              err,
            ),
          );

        await this.depositReceivedEmail
          .sendDepositReceivedEmail({
            toEmail: updated.guestEmail,
            companyId,
            storeId: updated.storeId,
            appointmentId: updated.id,
            serviceName: service?.name ?? 'your service',
            startAt: (updated.startAt as Date).toISOString(),
            guestName: updated.guestName,
            storeName: store?.name,
            locale: store?.defaultLocale ?? null,
            currency: updated.currency,
            depositPercent: updated.depositPercent as number | null,
            depositMinor: updated.depositMinor as number,
            totalMinor,
            contactEmail: store?.storeEmail ?? null,
            reference: updated.id.slice(0, 8).toUpperCase(),
            timezone: resource?.timezone ?? null,
          })
          .catch((err) =>
            console.error('Failed to send deposit received email:', err),
          );

        this.notifications
          .create({
            companyId,
            storeId: updated.storeId,
            type: 'deposit_received',
            title: 'Deposit received',
            body: `${updated.guestName} paid a deposit for ${service?.name ?? 'their booking'}`,
            data: { appointmentId: updated.id },
            channel: 'both',
          })
          .catch(console.error);
      })();
    }

    return updated;
  }

  // Customer/guest self-service cancel — no cutoff enforced in v1 (open
  // policy, per product decision).
  async cancelByGuest(
    companyId: string,
    appointmentId: string,
    guestEmail: string,
    reason?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, appointmentId);

    if (existing.guestEmail.toLowerCase() !== guestEmail.toLowerCase()) {
      throw new BadRequestException('Email does not match this appointment');
    }

    if (existing.status === 'cancelled' || existing.status === 'completed') {
      throw new BadRequestException(
        `Cannot cancel a ${existing.status} appointment`,
      );
    }

    const [updated] = await this.db
      .update(appointments)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: reason ?? 'Cancelled by customer',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    void this.googleCalendarSync
      .pushAppointmentCancelled(companyId, updated.storeId, appointmentId)
      .catch((err) =>
        console.error(
          'Failed to remove appointment from Google Calendar:',
          err,
        ),
      );

    // A receipt of their own cancellation — they already know why (they
    // typed the reason), but this confirms it actually went through.
    void this.sendCancellationEmail(companyId, updated).catch((err) =>
      console.error('Failed to send booking cancelled email:', err),
    );

    // Merchant-facing only — this is specifically the guest-initiated
    // cancel path, so the merchant needs telling a slot just freed up.
    // (The merchant's own cancellation, via updateStatus, doesn't need
    // this — they already know, they just did it.)
    void (async () => {
      const service = await this.db.query.services.findFirst({
        where: and(
          eq(services.companyId, companyId),
          eq(services.id, updated.serviceId),
        ),
      });

      this.notifications
        .create({
          companyId,
          storeId: updated.storeId,
          type: 'booking_cancelled',
          title: 'Booking cancelled',
          body: `${updated.guestName} cancelled ${service?.name ?? 'their booking'}`,
          data: { appointmentId: updated.id },
          channel: 'both',
        })
        .catch(console.error);
    })();

    return updated;
  }

  /**
   * Move an appointment to a new time, and optionally a new staff member.
   *
   * Merchant-initiated only. A client rescheduling themselves needs a
   * tokenised link and a cutoff policy, which is a separate feature.
   *
   * Staff can change in the same call: a new time often means a different
   * person is free, and splitting it into two operations would fail the
   * availability check in between.
   */
  async reschedule(
    companyId: string,
    appointmentId: string,
    dto: RescheduleAppointmentInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, appointmentId);

    if (existing.status === 'cancelled' || existing.status === 'completed') {
      throw new BadRequestException(
        `A ${existing.status} appointment cannot be rescheduled.`,
      );
    }

    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.id, existing.serviceId),
      ),
    });
    if (!service) throw new NotFoundException('Service not found');

    const startAt = new Date(dto.startAt);
    if (Number.isNaN(startAt.getTime())) {
      throw new BadRequestException('startAt is not a valid date');
    }

    // Derived, never taken from the caller: the duration belongs to the
    // service, and trusting a supplied end would let a booking silently
    // change length.
    const endAt = new Date(
      startAt.getTime() + (service.durationMinutes ?? 0) * 60_000,
    );

    const resourceId = dto.resourceId ?? existing.resourceId;

    // Reuses the same availability the booking flow uses, so working
    // hours, closures, lead time and buffers are all honoured by code
    // that already handles them rather than a second implementation.
    if (!dto.force) {
      const day = startAt.toISOString().slice(0, 10);
      const slots = await this.availability.getAvailableSlots(
        companyId,
        existing.storeId,
        existing.serviceId,
        day,
      );
      const wanted = startAt.toISOString();
      const free = slots.some(
        (sl) =>
          new Date(sl.startAt).toISOString() === wanted &&
          (!resourceId || !sl.resourceId || sl.resourceId === resourceId),
      );
      if (!free) {
        throw new BadRequestException(
          'That slot is not available. Choose another time, or force the change.',
        );
      }
    }

    // The no_overlapping_appointments constraint is the real guard: the
    // availability check above can be raced by a booking landing between
    // the two queries.
    const [updated] = await this.db
      .update(appointments)
      .set({ startAt, endAt, resourceId, updatedAt: new Date() })
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.id, appointmentId),
        ),
      )
      .returning();

    // Every other mutation bumps this; without it the schedule view
    // keeps serving the old time from cache.
    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'appointment',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: `Appointment rescheduled to ${startAt.toISOString()}`,
        changes: {
          before: (existing.startAt as Date).toISOString(),
          after: startAt.toISOString(),
        },
      });
    }

    // Google patches the existing event and emails attendees showing the
    // old time struck through — the behaviour merchants expect, and why
    // this updates rather than recreating.
    void this.googleCalendarSync
      .pushAppointmentUpdated(companyId, updated.storeId, updated.id)
      .catch((err) =>
        console.error('Failed to update appointment in Google Calendar:', err),
      );

    return updated;
  }
}
