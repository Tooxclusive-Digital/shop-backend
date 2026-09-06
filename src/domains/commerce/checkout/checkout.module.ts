import { Module } from '@nestjs/common';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { CheckoutService } from './checkout.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { ShippingOptionsService } from '../../fulfillment/shipping/services/shipping-options.service';
import { InventoryLocationsService } from '../inventory/services/inventory-locations.service';
import { ApiKeysService } from '../../iam/api-keys/api-keys.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { StoresService } from '../stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CheckoutPaymentsService } from './checkout-payment.service';
import { CartModule } from '../cart/cart.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  imports: [
    // CheckoutService reads checkout.charge_tax.
    CompanySettingsModule,
    CartModule,
    PaymentModule,
    SubscriptionsModule,
  ],
  providers: [
    CheckoutService,
    InventoryStockService,
    ShippingOptionsService,
    InventoryLocationsService,
    ApiKeysService,
    InventoryLedgerService,
    InvoiceService,
    InvoiceTotalsService,
    StoresService,
    AwsService,
    CheckoutPaymentsService,
  ],
  exports: [CheckoutService, CheckoutPaymentsService],
})
export class CheckoutModule {}
