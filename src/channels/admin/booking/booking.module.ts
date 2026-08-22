import { Module } from '@nestjs/common';
import { AdminServiceCategoriesModule } from './service-categories/service-categories.module';
import { AdminBookingLocationsModule } from './locations/booking-locations.module';
import { AdminServiceAddonsModule } from './service-addons/service-addons.module';
import { AdminServicesModule } from './services/services.module';
import { AdminResourcesModule } from './resources/resources.module';
import { AdminAppointmentsModule } from './appointments/appointments.module';

@Module({
  imports: [
    AdminServiceCategoriesModule,
    AdminBookingLocationsModule,
    AdminServiceAddonsModule,
    AdminServicesModule,
    AdminResourcesModule,
    AdminAppointmentsModule,
  ],
})
export class AdminBookingModule {}
