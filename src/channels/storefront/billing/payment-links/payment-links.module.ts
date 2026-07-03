import { Module } from '@nestjs/common';
import { StorefrontPaymentLinksController } from './payment-links.controller';
import { PaymentLinksModule as DomainModule } from 'src/domains/billing/payment-links/payment-links.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';

@Module({
  imports: [DomainModule, PaymentModule],
  controllers: [StorefrontPaymentLinksController],
})
export class StorefrontPaymentLinksModule {}
