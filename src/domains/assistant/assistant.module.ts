import { Module } from '@nestjs/common';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { AssistantReviewService } from './review/assistant-review.service';
import { AssistantVoiceService } from './services/assistant-voice.service';
import { AssistantReviewCronService } from './review/assistant-review.cron.service';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';
import { QuoteModule } from 'src/domains/commerce/quote/quote.module';
import { PaymentLinksModule } from 'src/domains/billing/payment-links/payment-links.module';
import { ReviewsModule } from 'src/domains/reviews/reviews.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { WalletModule } from 'src/domains/billing/wallet/wallet.module';
import { MailModule } from 'src/domains/mail/mail.module';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { CustomerSummaryModule } from 'src/domains/customers/summary/customer-summary.module';
import { BookingModule } from 'src/domains/booking/booking.module';
import { AssistantRecordsService } from './services/assistant-records.service';
import { AssistantBookingsService } from './services/assistant-bookings.service';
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
import { AssistantActionsService } from './actions/assistant-actions.service';
import { PriceChangeAction } from './actions/kinds/price-change.action';
import { StockAdjustmentAction } from './actions/kinds/stock-adjustment.action';
import { ProductCopyAction } from './actions/kinds/product-copy.action';
import { ProductStatusAction } from './actions/kinds/product-status.action';
import { ProductCategoriesAction } from './actions/kinds/product-categories.action';
import { MainPhotoAction } from './actions/kinds/main-photo.action';
import { AddVariantAction } from './actions/kinds/add-variant.action';
import { CreateProductAction } from './actions/kinds/create-product.action';
import { RecordPaymentAction } from './actions/kinds/record-payment.action';
import { FulfilOrdersAction } from './actions/kinds/fulfil-orders.action';
import { CancelOrdersAction } from './actions/kinds/cancel-orders.action';
import {
  CreateCustomerAction,
  UpdateCustomerAction,
} from './actions/kinds/customers.action';
import { CreateOrderAction } from './actions/kinds/create-order.action';
import { EditOrderAction } from './actions/kinds/edit-order.action';
import { OrderDeliveryAction } from './actions/kinds/order-delivery.action';
import {
  EditQuoteAction,
  SendQuoteAction,
} from './actions/kinds/quote-edits.action';
import {
  ConvertQuoteAction,
  CreateQuoteAction,
} from './actions/kinds/quotes.action';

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
    OrdersModule,
    QuoteModule,
    PaymentLinksModule,
    ReviewsModule,
    CompanySettingsModule,
    WalletModule,
    MailModule,
    PipelineModule,
    CustomerSummaryModule,
    BookingModule,
    NotificationModule,
  ],
  providers: [
    AssistantToolsService,
    AssistantChatService,
    AssistantSessionService,
    AssistantSessionCronService,
    AssistantContextService,
    AssistantBusinessService,
    AssistantRecordsService,
    AssistantBookingsService,
    AssistantLogService,
    SeoGenerationService,
    ProductContentGenerationService,
    CategoryContentGenerationService,
    AssistantActionsService,
    AssistantReviewService,
    AssistantReviewCronService,
    AssistantVoiceService,
    PriceChangeAction,
    StockAdjustmentAction,
    ProductCopyAction,
    ProductStatusAction,
    ProductCategoriesAction,
    MainPhotoAction,
    AddVariantAction,
    CreateProductAction,
    RecordPaymentAction,
    FulfilOrdersAction,
    CancelOrdersAction,
    CreateCustomerAction,
    UpdateCustomerAction,
    CreateOrderAction,
    CreateQuoteAction,
    ConvertQuoteAction,
    EditOrderAction,
    OrderDeliveryAction,
    EditQuoteAction,
    SendQuoteAction,
  ],
  exports: [
    AssistantChatService,
    AssistantActionsService,
    AssistantVoiceService,
    AssistantToolsService,
    SeoGenerationService,
    ProductContentGenerationService,
    CategoryContentGenerationService,
  ],
})
export class AssistantModule {}
