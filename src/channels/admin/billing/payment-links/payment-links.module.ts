import { Module } from '@nestjs/common';
import { PaymentLinksController } from './payment-links.controller';
import { PaymentLinksModule as DomainModule } from 'src/domains/billing/payment-links/payment-links.module';

@Module({
  imports: [DomainModule],
  controllers: [PaymentLinksController],
})
export class AdminPaymentLinksModule {}
