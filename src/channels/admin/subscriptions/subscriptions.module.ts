import { Module } from '@nestjs/common';
import {
  SubscriptionsController,
  BillingWebhookController,
} from './subscriptions.controller';
import {
  AppleIapController,
  AppleWebhookController,
} from './apple-iap.controller';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  imports: [SubscriptionsModule],
  controllers: [
    SubscriptionsController,
    BillingWebhookController,
    AppleIapController,
    AppleWebhookController,
  ],
})
export class AdminSubscriptionsModule {}
