import { Module } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AuthModule } from 'src/domains/auth/auth.module';
import { CompaniesModule } from 'src/domains/companies/companies.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { SetupModule } from 'src/domains/setup/setup.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CatalogModule } from 'src/domains/catalog/catalog.module';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';
import { QuoteModule } from 'src/domains/commerce/quote/quote.module';
import { CustomersModule } from 'src/domains/customers/customers.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { TaxModule } from 'src/domains/billing/tax/tax.module';
import { CompanyBankAccountsModule } from 'src/domains/billing/company-bank-accounts/company-bank-accounts.module';
import { InvoiceModule } from 'src/domains/billing/invoice/invoice.module';
import { InvoiceTemplatesModule } from 'src/domains/billing/invoice/invoice-templates/invoice-templates.module';
import { ShippingModule } from 'src/domains/fulfillment/shipping/shipping.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { StorefrontConfigModule } from 'src/domains/storefront-config/storefront-config.module';
import { ExpensesModule } from 'src/domains/expenses/expenses.module';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { CheckoutModule } from 'src/domains/commerce/checkout/checkout.module';
import { PipelineModule } from 'src/domains/pipeline/pipeline.module';
import { PermissionsModule } from 'src/domains/iam/permissions/permissions.module';
import { DiscountsModule } from 'src/domains/commerce/discounts/discounts.module';
import { CampaignsModule } from 'src/domains/campaigns/campaigns.module';
import { BlogModule } from 'src/domains/blog/blog.module';
import { DemoSeedService } from './demo-seed.service';
import { DemoSetupService } from './demo-setup.service';
import { DemoHistoryService } from './demo-history.service';
import { DemoResetService } from './demo-reset.service';

/**
 * Builds and nightly rebuilds the public demo store (docs/demo/plan.md),
 * through the same services as the admin, so it imports their modules.
 */
@Module({
  imports: [
    AuthModule,
    CompaniesModule,
    CompanySettingsModule,
    SetupModule,
    SubscriptionsModule,
    CatalogModule,
    InventoryModule,
    StoresModule,
    OrdersModule,
    QuoteModule,
    CustomersModule,
    PaymentModule,
    TaxModule,
    CompanyBankAccountsModule,
    InvoiceModule,
    InvoiceTemplatesModule,
    ShippingModule,
    LoyaltyModule,
    StorefrontConfigModule,
    ExpensesModule,
    CartModule,
    CheckoutModule,
    PipelineModule,
    PermissionsModule,
    DiscountsModule,
    CampaignsModule,
    BlogModule,
  ],
  providers: [
    DemoSeedService,
    DemoSetupService,
    DemoHistoryService,
    DemoResetService,
    AwsService,
  ],
  exports: [DemoResetService],
})
export class DemoSeedModule {}
