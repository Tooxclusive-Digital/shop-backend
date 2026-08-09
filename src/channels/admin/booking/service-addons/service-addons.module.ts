import { Module } from '@nestjs/common';
import { ServiceAddonsController } from './service-addons.controller';

@Module({
  controllers: [ServiceAddonsController],
})
export class AdminServiceAddonsModule {}
