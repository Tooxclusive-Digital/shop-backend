import { Module } from '@nestjs/common';
import { StorefrontBookingProfileController } from './profile.controller';

@Module({
  controllers: [StorefrontBookingProfileController],
})
export class StorefrontBookingProfileModule {}
