import { Module } from '@nestjs/common';
import { AdminCustomersController } from './admin-customers.controller';
import { MarketingOptInController } from './marketing-opt-in.controller';
import { GuardsModule } from '../common/guards/guards.module';

@Module({
  imports: [GuardsModule],
  controllers: [AdminCustomersController, MarketingOptInController],
})
export class AdminCustomersModule {}
