import { Module } from '@nestjs/common';
import { CheckoutService } from './checkout.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryAvailabilityService } from '../inventory/services/inventory-availability.service';
import { ShippingOptionsService } from '../../fulfillment/shipping/services/shipping-options.service';
import { InventoryLocationsService } from '../inventory/services/inventory-locations.service';
import { ApiKeysService } from '../../iam/api-keys/api-keys.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { StoresService } from '../stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { CheckoutPaymentsService } from './checkout-payment.service';
import { CheckoutCardPaymentService } from './checkout-card-payment.service';
import { CheckoutPaymentReconcileCronService } from './checkout-payment-reconcile.cron.service';
import { CartModule } from '../cart/cart.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CustomersModule } from 'src/domains/customers/customers.module';

@Module({
  imports: [CartModule, PaymentModule, SubscriptionsModule, CustomersModule],
  providers: [
    CheckoutService,
    InventoryStockService,
    InventoryAvailabilityService,
    ShippingOptionsService,
    InventoryLocationsService,
    ApiKeysService,
    InventoryLedgerService,
    InvoiceService,
    InvoiceTotalsService,
    StoresService,
    AwsService,
    CheckoutPaymentsService,
    CheckoutCardPaymentService,
    CheckoutPaymentReconcileCronService,
  ],
  exports: [
    CheckoutService,
    CheckoutPaymentsService,
    CheckoutCardPaymentService,
  ],
})
export class CheckoutModule {}
