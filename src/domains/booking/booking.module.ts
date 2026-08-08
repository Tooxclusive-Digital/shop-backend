import { Module } from '@nestjs/common';
import { ServiceCategoriesService } from './services/service-categories.service';
import { ServicesService } from './services/services.service';
import { BookingResourcesService } from './services/booking-resources.service';
import { BookingAvailabilityService } from './services/booking-availability.service';
import { AvailabilitySlotsService } from './services/availability-slots.service';
import { AppointmentsService } from './services/appointments.service';

@Module({
  providers: [
    ServiceCategoriesService,
    ServicesService,
    BookingResourcesService,
    BookingAvailabilityService,
    AvailabilitySlotsService,
    AppointmentsService,
  ],
  exports: [
    ServiceCategoriesService,
    ServicesService,
    BookingResourcesService,
    BookingAvailabilityService,
    AvailabilitySlotsService,
    AppointmentsService,
  ],
})
export class BookingModule {}
