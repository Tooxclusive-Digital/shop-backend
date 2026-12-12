import { Module } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { ProductsReportService } from './services/products-report.service';
import { InventoryReportService } from './services/inventory-report.service';
import { InvoiceReportService } from './services/invoice-report.service';
import { ReceivablesReportService } from './services/receivables-report.service';
import { FinanceReportService } from './services/finance-report.service';
import { OperationsReportService } from './services/operations-report.service';
import { DeliveryReportService } from './services/delivery-report.service';
import { StockPlanningReportService } from './services/stock-planning-report.service';
import { ReportRunnerService } from './services/report-runner.service';

/**
 * Every merchant-facing report, in one domain.
 *
 * These previously lived inside the domain whose data they read —
 * products under catalog, stock under inventory, statements under
 * billing — which meant there was no single place to see what reporting
 * existed, and each new report picked its own home. Reports are a
 * product surface in their own right: a client browses "Reports", not
 * "the catalog module's export endpoint".
 *
 * The owning modules still re-export their service so existing
 * controllers keep working; new work should import from here.
 */
@Module({
  providers: [
    AwsService,
    ProductsReportService,
    InventoryReportService,
    InvoiceReportService,
    ReceivablesReportService,
    FinanceReportService,
    OperationsReportService,
    DeliveryReportService,
    StockPlanningReportService,
    ReportRunnerService,
  ],
  exports: [
    ProductsReportService,
    InventoryReportService,
    InvoiceReportService,
    ReceivablesReportService,
    FinanceReportService,
    OperationsReportService,
    DeliveryReportService,
    StockPlanningReportService,
    ReportRunnerService,
  ],
})
export class ReportsModule {}
