import { Module } from '@nestjs/common';
import { StoreCreditModule } from 'src/domains/customers/store-credit/store-credit.module';
import { OrdersService } from './orders.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryLocationsService } from '../inventory/services/inventory-locations.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { ManualOrdersService } from './manual-orders.service';
import { AppointmentOrdersService } from './appointment-orders.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { OrderEditsService } from './order-edits.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { CreditNotesService } from 'src/domains/billing/invoice/credit-notes.service';
import { InvoicePdfService } from 'src/domains/billing/invoice/invoice-templates/invoice-pdf.service';
import { StoresService } from '../stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { ZohoBooksService } from 'src/domains/integration/zoho/zoho-books.service';
import { ZohoService } from 'src/domains/integration/zoho/zoho.service';
import { ZohoCommonHelper } from 'src/domains/integration/zoho/helpers/zoho-common.helper';
import { OrderDispatchService } from './order-dispatch.service';
import { RefundsService } from './refunds.service';
import { ReturnsService } from './returns.service';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { POSService } from './pos.service';
import { OrderInvoiceCronService } from './order-invoice.cron.service';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';

@Module({
  imports: [
    NotificationModule,
    PaymentModule,
    LoyaltyModule,
    StoreCreditModule,
  ],
  providers: [
    OrdersService,
    POSService,
    OrderDispatchService,
    RefundsService,
    ReturnsService,
    InventoryStockService,
    InventoryLocationsService,
    InventoryLedgerService,
    ManualOrdersService,
    AppointmentOrdersService,
    InvoiceService,
    OrderEditsService,
    InvoiceTotalsService,
    CreditNotesService,
    InvoicePdfService,
    StoresService,
    AwsService,
    ZohoBooksService,
    ZohoService,
    ZohoCommonHelper,
    OrderInvoiceCronService,
  ],
  exports: [
    OrdersService,
    ManualOrdersService,
    AppointmentOrdersService,
    OrderDispatchService,
    POSService,
    RefundsService,
    ReturnsService,
    OrderEditsService,
  ],
})
export class OrdersModule {}
