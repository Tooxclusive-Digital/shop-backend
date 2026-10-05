import { Module } from '@nestjs/common';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { MerchantWalletService } from './merchant-wallet.service';
import { WalletPayoutsService } from './wallet-payouts.service';
import { WalletCronService } from './wallet.cron.service';

@Module({
  imports: [PaymentModule],
  providers: [MerchantWalletService, WalletPayoutsService, WalletCronService],
  exports: [MerchantWalletService, WalletPayoutsService],
})
export class WalletModule {}
