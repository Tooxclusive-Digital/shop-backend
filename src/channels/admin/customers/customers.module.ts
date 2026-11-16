import { Module } from '@nestjs/common';
import { AdminCustomersController } from './admin-customers.controller';
import { MarketingOptInController } from './marketing-opt-in.controller';
import { GuardsModule } from '../common/guards/guards.module';
import { StoreCreditModule } from 'src/domains/customers/store-credit/store-credit.module';
import { CustomerSummaryModule } from 'src/domains/customers/summary/customer-summary.module';

@Module({
  imports: [GuardsModule, StoreCreditModule, CustomerSummaryModule],
  controllers: [AdminCustomersController, MarketingOptInController],
})
export class AdminCustomersModule {}
