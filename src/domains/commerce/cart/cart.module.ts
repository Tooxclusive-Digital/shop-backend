import { Module } from '@nestjs/common';
import { CheckoutService } from '../checkout/checkout.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryLocationsService } from '../inventory/services/inventory-locations.service';
import { JwtService } from '@nestjs/jwt';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { StoresService } from '../stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CartService } from './cart.service';
import { CartQueryService } from './services/cart-query.service';
import { CartLifecycleService } from './services/cart-lifecycle.service';
import { CartTokenService } from './services/cart-token.service';
import { CartItemMutationService } from './services/cart-item-mutation.service';
import { CartTotalsService } from './services/cart-totals.service';
import { AbandonedCartService } from './services/abandoned-cart.service';
import { AbandonedCartCronService } from './services/abandoned-cart-cron.service';
import { SampleBasketCronService } from './services/sample-basket-cron.service';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { CreditModule } from 'src/domains/subscriptions/credits/credits.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { InvoiceTotalsService } from 'src/domains/finance/invoice/invoice-totals.service';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { CustomersModule } from 'src/domains/customers/customers.module';

@Module({
  imports: [
    // to online orders at all.
    InventoryModule,
    NotificationModule,
    CreditModule,
    DiscountsModule,
    // CartModule provides its own CheckoutService instance (not imported
    // from CheckoutModule), so it needs the subscription dependency too.
    SubscriptionsModule,
    // Same reason: CheckoutService links WhatsApp guests to a customer record.
    CustomersModule,
    // The abandoned-cart sweep checks each company's recovery plugin
    // before mailing their customers.
    CompanySettingsModule,
  ],
  providers: [
    CartService,
    CartQueryService,
    CartLifecycleService,
    CartTokenService,
    CartItemMutationService,
    CartTotalsService,
    AbandonedCartService,
    AbandonedCartCronService,
    SampleBasketCronService,
    CheckoutService,
    InventoryStockService,
    InventoryLocationsService,
    JwtService,
    InventoryLedgerService,
    InvoiceService,
    InvoiceTotalsService,
    StoresService,
    AwsService,
  ],
  exports: [CartService, AbandonedCartService],
})
export class CartModule {}
