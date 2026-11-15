import { Module } from '@nestjs/common';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyEarnListener } from './loyalty-earn.listener';

@Module({
  providers: [LoyaltyService, LoyaltyEarnListener],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
