import { Module } from '@nestjs/common';
import { PaymentController } from './controllers/storefront-payment.controller';
import { PaymentReceiptController } from './controllers/storefront-payment-receipt.controller';
import { PaymentMethodsController } from './controllers/storefront-payment-methods.controller';
import { PaystackStorefrontController } from './controllers/paystack-storefront.controller';
import { StripeStorefrontController } from './controllers/stripe-storefront.controller';
import { StripeCheckoutWebhookController } from './controllers/stripe-checkout-webhook.controller';

@Module({
  controllers: [
    PaymentController,
    PaymentReceiptController,
    PaymentMethodsController,
    PaystackStorefrontController,
    StripeStorefrontController,
    StripeCheckoutWebhookController,
  ],
})
export class StorefrontPaymentModule {}
