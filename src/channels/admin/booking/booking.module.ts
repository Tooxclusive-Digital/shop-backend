import { Module } from '@nestjs/common';
import { AdminServiceCategoriesModule } from './service-categories/service-categories.module';
import { AdminServicesModule } from './services/services.module';
import { AdminResourcesModule } from './resources/resources.module';
import { AdminAppointmentsModule } from './appointments/appointments.module';

@Module({
  imports: [
    AdminServiceCategoriesModule,
    AdminServicesModule,
    AdminResourcesModule,
    AdminAppointmentsModule,
  ],
})
export class AdminBookingModule {}
