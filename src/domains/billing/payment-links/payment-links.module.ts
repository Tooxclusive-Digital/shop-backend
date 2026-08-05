import { Module } from '@nestjs/common';
import { PaymentLinksService } from './payment-links.service';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';

@Module({
  imports: [StoresModule, PaymentModule],
  providers: [PaymentLinksService],
  exports: [PaymentLinksService],
})
export class PaymentLinksModule {}
