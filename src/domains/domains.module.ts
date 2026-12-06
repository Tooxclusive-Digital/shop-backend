import { Global, Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { DrizzleModule } from 'src/infrastructure/drizzle/drizzle.module';
import { CacheModule } from 'src/infrastructure/cache/cache.module';
import { ExportCleanupService } from 'src/infrastructure/exports/export-clean.service';
import { CompaniesModule } from './companies/companies.module';
import { CompanySettingsModule } from './company-settings/company-settings.module';
import { IamModule } from './iam/iam.module';
import { NotificationModule } from './notification/notification.module';
import { CustomersModule } from './customers/customers.module';
import { StoresModule } from './commerce/stores/stores.module';
import { InventoryModule } from './commerce/inventory/inventory.module';
import { CatalogModule } from './catalog/catalog.module';
import { CartModule } from './commerce/cart/cart.module';
import { ShippingModule } from './fulfillment/shipping/shipping.module';
import { OrdersModule } from './commerce/orders/orders.module';
import { DeliveriesModule } from './commerce/deliveries/deliveries.module';
import { CheckoutModule } from './commerce/checkout/checkout.module';
import { ReviewsModule } from './reviews/reviews.module';
import { PickupModule } from './fulfillment/pickup/pickup.module';
import { BillingModule } from './billing/billing.module';
import { BlogModule } from './blog/blog.module';
import { MediaModule } from './media/media.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { StorefrontConfigModule } from './storefront-config/storefront-config.module';
import { QuoteModule } from './commerce/quote/quote.module';
import { MailModule } from './mail/mail.module';
import { IntegrationModule } from './integration/integration.module';
import { SetupModule } from './setup/setup.module';
import { SearchModule } from './search/search.module';
import { SupportModule } from './support/support.module';
import { CreditModule } from './subscriptions/credits/credits.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { LoyaltyModule } from './loyalty/loyalty.module';
import { ChatAlertsModule } from './inbox/alerts/chat-alerts.module';
import { AssistantModule } from './assistant/assistant.module';
import { DiscountsModule } from './commerce/discounts/discounts.module';
import { BookingModule } from './booking/booking.module';
import { ReportsModule } from './reports/reports.module';
import { FxModule } from './fx/fx.module';
import { WalletModule } from './billing/wallet/wallet.module';

@Global()
@Module({
  providers: [ExportCleanupService],
  imports: [
    ReportsModule,
    AuditModule,
    AuthModule,
    DrizzleModule,
    CompanySettingsModule,
    CacheModule,
    CompaniesModule,
    IamModule,
    NotificationModule,
    CustomersModule,
    StoresModule,
    InventoryModule,
    CatalogModule,
    CartModule,
    ShippingModule,
    OrdersModule,
    DeliveriesModule,
    CheckoutModule,
    ReviewsModule,
    PickupModule,
    BillingModule,
    BlogModule,
    MediaModule,
    AnalyticsModule,
    StorefrontConfigModule,
    QuoteModule,
    MailModule,
    IntegrationModule,
    SetupModule,
    SearchModule,
    SupportModule,
    CreditModule,
    CampaignsModule,
    SubscriptionsModule,
    LoyaltyModule,
    ChatAlertsModule,
    AssistantModule,
    DiscountsModule,
    BookingModule,
    FxModule,
    WalletModule,
  ],
  exports: [
    AuditModule,
    AuthModule,
    DrizzleModule,
    CompanySettingsModule,
    CacheModule,
    CompaniesModule,
    IamModule,
    NotificationModule,
    CustomersModule,
    StoresModule,
    InventoryModule,
    CatalogModule,
    CartModule,
    ShippingModule,
    OrdersModule,
    DeliveriesModule,
    CheckoutModule,
    ReviewsModule,
    PickupModule,
    BillingModule,
    BlogModule,
    MediaModule,
    AnalyticsModule,
    StorefrontConfigModule,
    QuoteModule,
    MailModule,
    IntegrationModule,
    SetupModule,
    SearchModule,
    SupportModule,
    CreditModule,
    CampaignsModule,
    SubscriptionsModule,
    LoyaltyModule,
    AssistantModule,
    DiscountsModule,
    BookingModule,
    FxModule,
    WalletModule,
  ],
})
export class DomainsModule {}
