import { Module } from '@nestjs/common';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { StripeSalescentaWebhookController } from './stripe-salescenta-webhook.controller';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { PaymentModule } from 'src/domains/finance/payment/payment.module';
import { PaymentLinksModule } from 'src/domains/finance/payment-links/payment-links.module';
import { CheckoutModule } from 'src/domains/commerce/checkout/checkout.module';

@Module({
  imports: [
    SubscriptionsModule,
    PaymentModule,
    PaymentLinksModule,
    CheckoutModule,
  ],
  controllers: [PaystackWebhookController, StripeSalescentaWebhookController],
})
export class WebhooksChannelModule {}
