import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { findReport } from '../report-registry';
import { resolveDateRange, type ReportDatePreset } from '../report-date-range';
import { ProductsReportService } from './products-report.service';
import { FinanceReportService } from './finance-report.service';
import { OperationsReportService } from './operations-report.service';
import { DeliveryReportService } from './delivery-report.service';
import { StockPlanningReportService } from './stock-planning-report.service';
import type { ReportData, ReportQuery } from '../report-data.types';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies } from 'src/infrastructure/drizzle/schema';
import { eq } from 'drizzle-orm';
import { ExportUtil } from 'src/infrastructure/exports/export.util';
import { InventoryReportService } from './inventory-report.service';
import { InvoiceReportService } from './invoice-report.service';
import { ReceivablesReportService } from './receivables-report.service';
import { splitByLocation } from '../split-by-location';

export type RunReportInput = {
  companyId: string;
  reportKey: string;
  preset?: ReportDatePreset;
  from?: string;
  to?: string;
  format?: 'csv' | 'excel';
  storeId?: string;
  customerId?: string;
  locationId?: string;
};

/**
 * Dispatches a registry key to the service that produces it.
 *
 * One entry point so the controller does not grow a branch per report,
 * and so date-range resolution and "does this report exist" happen in
 * exactly one place rather than being re-implemented per endpoint.
 *
 * Runs synchronously and returns a download URL — these are minutes of
 * data, not hours, and a merchant clicking "Run report" expects a file,
 * not a job id to poll.
 */
@Injectable()
export class ReportRunnerService {
  constructor(
    private readonly products: ProductsReportService,
    private readonly inventory: InventoryReportService,
    private readonly invoices: InvoiceReportService,
    private readonly receivables: ReceivablesReportService,
    private readonly finance: FinanceReportService,
    private readonly operations: OperationsReportService,
    private readonly deliveries: DeliveryReportService,
    private readonly planning: StockPlanningReportService,
    private readonly aws: AwsService,
    @Inject(DRIZZLE) private readonly drizzle: db,
  ) {}

  /**
   * The zone a company reads its reports in.
   *
   * Day grouping has to match the zone the date range implies, so this is
   * read per run rather than assumed. Falls back to UTC, which is also
   * the column default.
   */
  private async timezoneFor(companyId: string): Promise<string> {
    const [row] = await this.drizzle
      .select({ timezone: companies.timezone })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    return row?.timezone || 'UTC';
  }

  /**
   * Turns an on-screen report into a file.
   *
   * Built from the same ReportData the table renders, so the export and
   * the screen can never disagree — a merchant who exports what they are
   * looking at gets exactly that, including the totals row.
   */
  private async exportFromData(
    data: ReportData,
    reportKey: string,
    companyId: string,
    format: 'csv' | 'excel',
  ): Promise<{ url: string }> {
    if (!data.rows.length) {
      throw new BadRequestException('No data available for this report');
    }

    const columns = data.columns.map((c) => ({
      field: c.field,
      title: c.title,
    }));

    // The totals row is part of the report, so it belongs in the file.
    const rows: Record<string, unknown>[] = [...data.rows];
    if (data.totals) rows.push(data.totals);

    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filenameBase = `${reportKey}_${stamp}`;

    const filePath =
      format === 'excel'
        ? await ExportUtil.exportToExcel(rows, columns, filenameBase)
        : ExportUtil.exportToCSV(rows, columns, filenameBase);

    const uploaded = await this.aws.uploadFilePath(
      filePath,
      companyId,
      'report',
      'reports',
    );
    return ReportRunnerService.url(uploaded);
  }

  /**
   * Payments Received and Sales Summary, split by location the way
   * Stock Valuation is: a section per location with its total, a total
   * for all of them, and in Excel a Summary sheet and a sheet per
   * location. A merchant with no locations gets the plain table.
   */
  private async exportByLocation(
    input: RunReportInput,
    reportKey: string,
    format: 'csv' | 'excel',
    opts: { countTitle?: string } = {},
  ): Promise<{ url: string }> {
    const data = await this.data(input);
    if (!data.rows.length) {
      throw new BadRequestException('No data available for this report');
    }
    const split = splitByLocation(data, opts);
    if (!split) {
      return this.exportFromData(data, reportKey, input.companyId, format);
    }

    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filenameBase = `${reportKey}_${stamp}`;
    const filePath =
      format === 'excel'
        ? await ExportUtil.exportToExcelMultipleSheets(
            split.sheets,
            filenameBase,
          )
        : ExportUtil.exportToCSV(split.csvRows, split.columns, filenameBase);

    const uploaded = await this.aws.uploadFilePath(
      filePath,
      input.companyId,
      'report',
      'reports',
    );
    return ReportRunnerService.url(uploaded);
  }

  /**
   * The on-screen table for a report.
   *
   * Separate from run(): a report is read first and exported second, and
   * the two answer different questions — this returns rows, run() returns
   * a file. Dispatch lives here so neither the controller nor the
   * services need to know the full list.
   */
  async data(input: RunReportInput): Promise<ReportData> {
    const definition = findReport(input.reportKey);
    if (!definition) {
      throw new BadRequestException(`Unknown report: ${input.reportKey}`);
    }

    const q: ReportQuery = {
      companyId: input.companyId,
      timezone: await this.timezoneFor(input.companyId),
      from: input.from,
      to: input.to,
      storeId: input.storeId,
      customerId: input.customerId,
      locationId: input.locationId,
    };

    switch (definition.key) {
      // ---- receivables ---------------------------------------------
      case 'ar_aging_summary':
        return this.receivables.arAgingSummaryData(q);
      case 'ar_aging_details':
        return this.receivables.arAgingDetailsData(q);
      case 'customer_balance_summary':
        return this.receivables.customerBalanceSummaryData(q);
      case 'invoice_details':
        return this.operations.invoiceDetailsData(q);
      case 'credit_note_details':
        return this.finance.creditNoteDetails(q);

      // ---- payments -------------------------------------------------
      case 'payments_received':
        return this.finance.paymentsReceived(q);
      case 'payments_by_account':
        return this.finance.paymentsByAccount(q);
      case 'time_to_get_paid':
        return this.finance.timeToGetPaid(q);

      // ---- sales ----------------------------------------------------
      case 'sales_summary':
        return this.finance.salesSummary(q);
      case 'gross_profit':
        return this.finance.grossProfit(q);
      case 'sales_by_item':
        return this.finance.salesByItem(q);
      case 'sales_by_customer':
        return this.finance.salesByCustomer(q);
      case 'discount_usage':
        return this.finance.discountUsage(q);
      case 'returns_summary':
        return this.finance.returnsSummary(q);
      case 'return_reasons':
        return this.finance.returnReasons(q);

      // ---- expenses -------------------------------------------------
      case 'profit_and_loss':
        return this.finance.profitAndLoss(q);
      case 'expense_summary':
        return this.finance.expenseSummary(q);
      case 'expense_details':
        return this.finance.expenseDetails(q);

      // ---- tax ------------------------------------------------------
      case 'tax_summary':
        return this.finance.taxSummary(q);

      // ---- inventory ------------------------------------------------
      case 'stock_snapshot':
        return this.operations.stockSnapshotData(q);
      case 'low_stock':
        return this.operations.lowStockData(q);
      case 'stock_movements':
        return this.operations.stockMovementsData(q);
      case 'stock_valuation':
        return this.operations.stockValuationData(q);
      case 'dead_stock':
        return this.operations.deadStockData(q);
      case 'stock_period':
        return this.operations.stockMovementSummaryData(q);
      case 'stock_in_transit':
        return this.operations.stockInTransitData(q);
      case 'transfer_summary':
        return this.operations.transferSummaryData(q);
      case 'stock_cover':
        return this.planning.stockCoverData(q);
      case 'stock_rebalance':
        return this.planning.stockRebalanceData(q);
      case 'stock_count_variance':
        return this.planning.stockCountVarianceData(q);
      case 'stock_losses':
        return this.operations.stockLossesData(q);
      case 'oversold_stock':
        return this.operations.oversoldStockData(q);
      case 'dispatch_summary':
        return this.operations.dispatchSummaryData(q);

      // ---- deliveries -----------------------------------------------
      case 'delivery_details':
        return this.deliveries.deliveryDetailsData(q);
      case 'delivery_riders':
        return this.deliveries.deliveryRidersData(q);

      // ---- catalog --------------------------------------------------
      case 'products_export':
        return this.operations.productsData(q);

      default:
        throw new BadRequestException(
          `Report "${definition.key}" is not available yet`,
        );
    }
  }

  /**
   * Upload helpers return { key, url }; callers only need the URL, and
   * exposing the S3 key would leak internal storage layout.
   */
  private static url(result: { url: string } | string | null | undefined): {
    url: string;
  } {
    if (!result) {
      throw new BadRequestException('No data available for this report');
    }
    return { url: typeof result === 'string' ? result : result.url };
  }

  async run(input: RunReportInput): Promise<{ url: string }> {
    const definition = findReport(input.reportKey);
    if (!definition) {
      throw new BadRequestException(`Unknown report: ${input.reportKey}`);
    }

    const { companyId, storeId, customerId, locationId } = input;
    const format = input.format ?? 'csv';

    // Snapshot reports describe a moment, so a date range is meaningless
    // for them — resolving one would imply a filter that is not applied.
    const range =
      definition.kind === 'period'
        ? resolveDateRange(input.preset ?? 'this_month', {
            from: input.from,
            to: input.to,
          })
        : null;

    switch (definition.key) {
      // ---- receivables ---------------------------------------------
      case 'ar_aging_summary':
        return ReportRunnerService.url(
          await this.receivables.exportArAgingSummary(companyId, {
            storeId,
            format,
          }),
        );

      case 'ar_aging_details':
        return ReportRunnerService.url(
          await this.receivables.exportArAgingDetails(companyId, {
            storeId,
            customerId,
            format,
          }),
        );

      // ---- payments and sales, split by location -----------------
      case 'payments_received':
        return this.exportByLocation(input, definition.key, format, {
          countTitle: 'Payments',
        });

      case 'sales_summary':
        return this.exportByLocation(input, definition.key, format, {
          countTitle: 'Sales',
        });

      // ---- billing --------------------------------------------------
      case 'invoice_details':
        return ReportRunnerService.url(
          await this.invoices.exportMonthlyStatement(companyId, {
            from: range!.from,
            to: range!.to,
            storeId,
            format,
          }),
        );

      // ---- inventory ------------------------------------------------
      case 'stock_snapshot':
        return ReportRunnerService.url(
          await this.inventory.exportStockSnapshot(companyId, {
            storeId,
            locationId,
            format,
          }),
        );

      case 'low_stock':
        return ReportRunnerService.url(
          await this.inventory.exportLowStock(companyId, { storeId, format }),
        );

      case 'stock_movements':
        return ReportRunnerService.url(
          await this.inventory.exportMovements(companyId, {
            storeId,
            locationId,
            from: range!.from.toISOString(),
            to: range!.to.toISOString(),
            format,
          }),
        );

      // ---- catalog --------------------------------------------------
      case 'stock_valuation':
        return ReportRunnerService.url(
          await this.inventory.exportValuation(companyId, {
            storeId,
            locationId,
            format,
          }),
        );

      case 'dead_stock':
        return ReportRunnerService.url(
          await this.inventory.exportDeadStock(companyId, { storeId, format }),
        );

      // Stock Movement Summary, Stock in Transit, Transfer Summary, Stock
      // Losses, Oversold Stock, the stock planning and count reports and
      // the delivery reports export from their on-screen data (default
      // below), so the file is the table.

      case 'dispatch_summary':
        return ReportRunnerService.url(
          await this.inventory.exportDispatchSummary(companyId, {
            storeId,
            from: range!.from.toISOString(),
            to: range!.to.toISOString(),
            format,
          }),
        );

      case 'products_export':
        return ReportRunnerService.url(
          await this.products.exportProductsToS3(companyId, {
            storeId,
            format,
          }),
        );

      default:
        // Everything else exports from the same ReportData the table
        // renders, so screen and file always agree. The bespoke cases
        // above stay because they produce richer files (branded PDFs,
        // multi-sheet workbooks) than a flat table can.
        return this.exportFromData(
          await this.data(input),
          definition.key,
          companyId,
          format,
        );
    }
  }
}
