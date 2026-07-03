import { Module } from '@nestjs/common';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';

@Module({
  imports: [LoyaltyModule],
  controllers: [LoyaltyController],
})
export class LoyaltyAdminModule {}
