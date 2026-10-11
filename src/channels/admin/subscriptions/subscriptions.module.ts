import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { Module } from '@nestjs/common';
import {
  SubscriptionsController,
  BillingWebhookController,
} from './subscriptions.controller';
import {
  AppleIapController,
  AppleWebhookController,
} from './apple-iap.controller';
import {
  GoogleIapController,
  GoogleWebhookController,
} from './google-iap.controller';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  // CatalogModule for ProductsService: /subscriptions/me returns a
  // hasProducts flag the admin sidebar uses to hide the stock-dependent
  // sections, so the flag rides along on a call it already makes.
  imports: [SubscriptionsModule, CatalogModule, InventoryModule],
  controllers: [
    SubscriptionsController,
    BillingWebhookController,
    AppleIapController,
    AppleWebhookController,
    GoogleIapController,
    GoogleWebhookController,
  ],
})
export class AdminSubscriptionsModule {}
