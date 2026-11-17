import { Module } from '@nestjs/common';
import { StoreCreditModule } from 'src/domains/customers/store-credit/store-credit.module';
import { AnalyticsModule } from 'src/domains/analytics/analytics.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { InvoiceModule } from 'src/domains/billing/invoice/invoice.module';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { CampaignsModule } from 'src/domains/campaigns/campaigns.module';
import { CustomersModule } from 'src/domains/customers/customers.module';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { DiscountsModule } from 'src/domains/commerce/discounts/discounts.module';
import { ShippingModule } from 'src/domains/fulfillment/shipping/shipping.module';
import { TaxModule } from 'src/domains/billing/tax/tax.module';
import { CacheModule } from 'src/infrastructure/cache/cache.module';
import { AiServiceModule } from 'src/infrastructure/ai-service/ai-service.module';
import { ReportsModule } from 'src/domains/reports/reports.module';
import { AssistantToolsService } from './services/assistant-tools.service';
import { AssistantChatService } from './services/assistant-chat.service';
import { AssistantSessionService } from './services/assistant-session.service';
import { AssistantSessionCronService } from './services/assistant-session.cron.service';
import { AssistantContextService } from './services/assistant-context.service';
import { AssistantBusinessService } from './services/assistant-business.service';
import { AssistantLogService } from './services/assistant-log.service';
import { SeoGenerationService } from './services/seo-generation.service';
import { ProductContentGenerationService } from './services/product-content-generation.service';
import { CategoryContentGenerationService } from './services/category-content-generation.service';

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
    StoreCreditModule,
    CatalogModule,
    DiscountsModule,
    ShippingModule,
    TaxModule,
    CacheModule,
    AiServiceModule,
    ReportsModule,
  ],
  providers: [
    AssistantToolsService,
    AssistantChatService,
    AssistantSessionService,
    AssistantSessionCronService,
    AssistantContextService,
    AssistantBusinessService,
    AssistantLogService,
    SeoGenerationService,
    ProductContentGenerationService,
    CategoryContentGenerationService,
  ],
  exports: [
    AssistantChatService,
    AssistantToolsService,
    SeoGenerationService,
    ProductContentGenerationService,
    CategoryContentGenerationService,
  ],
})
export class AssistantModule {}
