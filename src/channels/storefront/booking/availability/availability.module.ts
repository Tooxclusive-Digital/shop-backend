import { Module } from '@nestjs/common';
import { StorefrontAvailabilityController } from './availability.controller';

@Module({
  controllers: [StorefrontAvailabilityController],
})
export class StorefrontAvailabilityModule {}
