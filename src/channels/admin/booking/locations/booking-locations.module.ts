import { Module } from '@nestjs/common';
import { BookingLocationsController } from './booking-locations.controller';

@Module({
  controllers: [BookingLocationsController],
})
export class AdminBookingLocationsModule {}
