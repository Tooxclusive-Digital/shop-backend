import { Module } from '@nestjs/common';
import { StoreCreditModule } from 'src/domains/customers/store-credit/store-credit.module';
import { InvoiceService } from './invoice.service';
import { InvoiceReportService } from 'src/domains/reports/services/invoice-report.service';
import { InvoiceTemplatesModule } from './invoice-templates/invoice-templates.module';
import { InvoicePdfService } from './invoice-templates/invoice-pdf.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { InvoiceTotalsService } from './invoice-totals.service';
import { PaymentService } from '../payment/services/payment.service';
import { ZohoInvoicesService } from 'src/domains/integration/zoho/zoho-invoices.service';
import { ZohoService } from 'src/domains/integration/zoho/zoho.service';
import { ZohoCommonHelper } from 'src/domains/integration/zoho/helpers/zoho-common.helper';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';

@Module({
  providers: [
    InvoiceService,
    InvoiceReportService,
    InvoicePdfService,
    AwsService,
    InvoiceTotalsService,
    PaymentService,
    // PaymentService's dependencies (late-payment reinstatement).
    InventoryStockService,
    InventoryLocationsService,
    InventoryLedgerService,
    ZohoInvoicesService,
    ZohoService,
    ZohoCommonHelper,
  ],
  imports: [InvoiceTemplatesModule, StoreCreditModule],
  exports: [
    InvoiceService,
    InvoiceReportService,
    InvoicePdfService,
    AwsService,
    InvoiceTotalsService,
    PaymentService,
    InvoiceTemplatesModule,
    ZohoInvoicesService,
    ZohoService,
    ZohoCommonHelper,
  ],
})
export class InvoiceModule {}
