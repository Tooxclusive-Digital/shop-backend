import { Module } from '@nestjs/common';
import { StorefrontServicesController } from './services.controller';

@Module({
  controllers: [StorefrontServicesController],
})
export class StorefrontServicesModule {}
