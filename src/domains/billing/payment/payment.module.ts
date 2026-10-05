import { Module } from '@nestjs/common';
import { PaymentService } from './services/payment.service';
import { InvoiceService } from '../invoice/invoice.service';
import { InvoiceTotalsService } from '../invoice/invoice-totals.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { PaymentReceiptService } from './services/payment-receipt.service';
import { ApiKeysService } from 'src/domains/iam/api-keys/api-keys.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { PaymentMethodsService } from './services/payment-methods.service';
import { PaystackService } from './services/paystack.service';
import { StripeService } from './services/stripe.service';
import { StripeConnectService } from './services/stripe-connect.service';
import { StripeSalescentaService } from './services/stripe-salescenta.service';
import { PaystackTransfersService } from './services/paystack-transfers.service';
import { PaystackSubaccountsService } from './services/paystack-subaccounts.service';
import { PaystackRefundsService } from './services/paystack-refunds.service';
import { PaystackPayoutsService } from './services/paystack-payouts.service';
import { PaystackPayoutsSyncService } from './services/paystack-payouts-sync.service';
import { HttpModule } from '@nestjs/axios';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';

@Module({
  imports: [HttpModule, LoyaltyModule],
  providers: [
    PaymentService,
    InvoiceService,
    InvoiceTotalsService,
    AwsService,
    PaymentReceiptService,
    ApiKeysService,
    StoresService,
    PaymentMethodsService,
    PaystackService,
    StripeService,
    StripeConnectService,
    StripeSalescentaService,
    PaystackTransfersService,
    PaystackSubaccountsService,
    PaystackRefundsService,
    PaystackPayoutsService,
    PaystackPayoutsSyncService,
    NotificationModule,
    // PaymentService reinstates orders whose stock hold expired before a
    // late payment landed — see InventoryStockService.reinstateExpiredOrderInTx.
    InventoryStockService,
    InventoryLocationsService,
    InventoryLedgerService,
  ],
  exports: [
    PaymentService,
    PaymentMethodsService,
    PaymentReceiptService,
    PaystackService,
    StripeService,
    StripeConnectService,
    StripeSalescentaService,
    PaystackTransfersService,
    PaystackSubaccountsService,
    PaystackRefundsService,
    PaystackPayoutsService,
  ],
})
export class PaymentModule {}
