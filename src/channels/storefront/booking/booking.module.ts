import { Module } from '@nestjs/common';
import { StorefrontServicesModule } from './services/services.module';
import { StorefrontAvailabilityModule } from './availability/availability.module';
import { StorefrontAppointmentsModule } from './appointments/appointments.module';
import { StorefrontBookingProfileModule } from './profile/profile.module';

@Module({
  imports: [
    StorefrontServicesModule,
    StorefrontAvailabilityModule,
    StorefrontAppointmentsModule,
    StorefrontBookingProfileModule,
  ],
})
export class StorefrontBookingModule {}
