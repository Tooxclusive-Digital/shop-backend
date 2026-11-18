import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { InboxModule } from 'src/domains/inbox/inbox.module';
import { CreditModule } from 'src/domains/subscriptions/credits/credits.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { AgentLiveService, AGENT_QUEUE } from './services/agent-live.service';
import { AgentQueueProcessor } from './agent-queue.processor';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { ShippingModule } from 'src/domains/fulfillment/shipping/shipping.module';
import { PickupModule } from 'src/domains/fulfillment/pickup/pickup.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { StorefrontConfigModule } from 'src/domains/storefront-config/storefront-config.module';
import { CustomersModule } from 'src/domains/customers/customers.module';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { AgentSettingsService } from './services/agent-settings.service';
import { AgentToolsService } from './services/agent-tools.service';
import { AgentDataService } from './services/agent-data.service';
import { AgentCartService } from './services/agent-cart.service';
import { AgentTryService } from './services/agent-try.service';
import { AgentOverviewService } from './services/agent-overview.service';
import { AgentTeachService } from './services/agent-teach.service';
import { AiServiceModule } from 'src/infrastructure/ai-service/ai-service.module';

/**
 * The customer-facing sales agent (Temi until the merchant renames it):
 * its per-store settings and the customer-safe tools shop-ai runs.
 */
@Module({
  imports: [
    CatalogModule,
    ShippingModule,
    PickupModule,
    StoresModule,
    PaymentModule,
    StorefrontConfigModule,
    CustomersModule,
    CartModule,
    InventoryModule,
    AiServiceModule,
    InboxModule,
    CreditModule,
    SubscriptionsModule,
    BullModule.registerQueue({ name: AGENT_QUEUE }),
  ],
  providers: [
    AgentSettingsService,
    AgentCartService,
    AgentToolsService,
    AgentDataService,
    AgentTryService,
    AgentOverviewService,
    AgentTeachService,
    AgentLiveService,
    AgentQueueProcessor,
  ],
  exports: [
    AgentSettingsService,
    AgentToolsService,
    AgentDataService,
    AgentTryService,
    AgentOverviewService,
    AgentTeachService,
    AgentLiveService,
  ],
})
export class AgentModule {}
