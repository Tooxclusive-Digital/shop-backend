import { Module } from '@nestjs/common';
import { PaymentLinksService } from './payment-links.service';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';

@Module({
  imports: [StoresModule],
  providers: [PaymentLinksService],
  exports: [PaymentLinksService],
})
export class PaymentLinksModule {}
