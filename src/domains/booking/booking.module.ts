import { Module } from '@nestjs/common';
import { ServiceCategoriesService } from './services/service-categories.service';
import { BookingLocationsService } from './services/booking-locations.service';
import { ServiceAddonsService } from './services/service-addons.service';
import { ServicesService } from './services/services.service';
import { BookingResourcesService } from './services/booking-resources.service';
import { BookingAvailabilityService } from './services/booking-availability.service';
import { AvailabilitySlotsService } from './services/availability-slots.service';
import { AppointmentsService } from './services/appointments.service';
import { BookingCheckoutService } from './services/booking-checkout.service';
import { BookingHoldExpiryCronService } from './services/booking-hold-expiry.cron.service';
import { BookingRemindersService } from './services/booking-reminders.service';
import { BookingReminderCronService } from './services/booking-reminder.cron.service';
import { BookingEmailVerificationService } from './services/booking-email-verification.service';
import { BookingProfileService } from './services/booking-profile.service';
import { BookingPaymentsService } from './services/booking-payments.service';
import { BookingPaymentReconcileCronService } from './services/booking-payment-reconcile.cron.service';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { GoogleCalendarModule } from 'src/domains/integration/google-calendar/google-calendar.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { CustomersModule } from 'src/domains/customers/customers.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  imports: [
    NotificationModule,
    StoresModule,
    GoogleCalendarModule,
    PaymentModule,
    OrdersModule,
    CompanySettingsModule,
    CustomersModule,
    SubscriptionsModule,
  ],
  providers: [
    ServiceCategoriesService,
    BookingLocationsService,
    ServiceAddonsService,
    ServicesService,
    BookingResourcesService,
    BookingAvailabilityService,
    AvailabilitySlotsService,
    AppointmentsService,
    // Checkout was its own domain (booking-checkout) — five files whose only
    // outside consumer was a single controller, importing BookingModule to
    // do anything. It is the same bounded context.
    BookingCheckoutService,
    BookingHoldExpiryCronService,
    BookingRemindersService,
    BookingReminderCronService,
    BookingEmailVerificationService,
    BookingProfileService,
    BookingPaymentsService,
    BookingPaymentReconcileCronService,
  ],
  exports: [
    ServiceCategoriesService,
    BookingLocationsService,
    ServiceAddonsService,
    ServicesService,
    BookingResourcesService,
    BookingAvailabilityService,
    AvailabilitySlotsService,
    AppointmentsService,
    BookingCheckoutService,
    BookingEmailVerificationService,
    BookingProfileService,
    BookingPaymentsService,
  ],
})
export class BookingModule {}
