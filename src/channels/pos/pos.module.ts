import { Module } from '@nestjs/common';
import { POSController } from './pos.controller';

// POSService itself is provided by the (Global) DomainsModule, same as
// every other domain service — nothing to register here beyond the
// controller. See pos.controller.ts for why this channel exists.
@Module({
  controllers: [POSController],
})
export class POSChannelModule {}
