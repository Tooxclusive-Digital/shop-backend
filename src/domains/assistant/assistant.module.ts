import { Module } from '@nestjs/common';
import { AnalyticsModule } from 'src/domains/analytics/analytics.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { InvoiceModule } from 'src/domains/billing/invoice/invoice.module';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { CampaignsModule } from 'src/domains/campaigns/campaigns.module';
import { CustomersModule } from 'src/domains/customers/customers.module';
import { CacheModule } from 'src/infrastructure/cache/cache.module';
import { AssistantToolsService } from './services/assistant-tools.service';
import { AssistantChatService } from './services/assistant-chat.service';
import { AssistantHistoryService } from './services/assistant-history.service';
import { AssistantLogService } from './services/assistant-log.service';

@Module({
  imports: [
    AnalyticsModule,
    InventoryModule,
    SubscriptionsModule,
    InvoiceModule,
    CartModule,
    LoyaltyModule,
    CampaignsModule,
    CustomersModule,
    CacheModule,
  ],
  providers: [
    AssistantToolsService,
    AssistantChatService,
    AssistantHistoryService,
    AssistantLogService,
  ],
  exports: [AssistantChatService],
})
export class AssistantModule {}
