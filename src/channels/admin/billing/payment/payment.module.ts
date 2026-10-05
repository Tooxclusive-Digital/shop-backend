import { Module } from '@nestjs/common';
import { PaymentController } from './controllers/payment.controller';
import { PaymentReceiptController } from './controllers/payment-receipt.controller';
import { PaymentMethodsController } from './controllers/payment-methods.controller';
import { StripeConnectController } from './controllers/stripe-connect.controller';
import { PaystackSubaccountsController } from './controllers/paystack-subaccounts.controller';
import { PayoutsController } from './controllers/payouts.controller';
import { WalletController } from './controllers/wallet.controller';

@Module({
  controllers: [
    PaymentController,
    PaymentReceiptController,
    PaymentMethodsController,
    StripeConnectController,
    PaystackSubaccountsController,
    PayoutsController,
    WalletController,
  ],
})
export class PaymentModule {}
