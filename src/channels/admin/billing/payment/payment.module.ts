import { Module } from '@nestjs/common';
import { PaymentController } from './controllers/payment.controller';
import { PaymentReceiptController } from './controllers/payment-receipt.controller';
import { PaymentMethodsController } from './controllers/payment-methods.controller';
import { StripeConnectController } from './controllers/stripe-connect.controller';

@Module({
  controllers: [
    PaymentController,
    PaymentReceiptController,
    PaymentMethodsController,
    StripeConnectController,
  ],
})
export class PaymentModule {}
