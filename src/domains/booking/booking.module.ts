import { Module } from '@nestjs/common';
import { ServiceCategoriesService } from './services/service-categories.service';
import { BookingLocationsService } from './services/booking-locations.service';
import { ServiceAddonsService } from './services/service-addons.service';
import { ServicesService } from './services/services.service';
import { BookingResourcesService } from './services/booking-resources.service';
import { BookingAvailabilityService } from './services/booking-availability.service';
import { AvailabilitySlotsService } from './services/availability-slots.service';
import { AppointmentsService } from './services/appointments.service';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { GoogleCalendarModule } from 'src/domains/integration/google-calendar/google-calendar.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { CustomersModule } from 'src/domains/customers/customers.module';

@Module({
  imports: [
    NotificationModule,
    StoresModule,
    GoogleCalendarModule,
    PaymentModule,
    OrdersModule,
    CompanySettingsModule,
    CustomersModule,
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
  ],
})
export class BookingModule {}
