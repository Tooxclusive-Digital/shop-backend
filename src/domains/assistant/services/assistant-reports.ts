import {
  reportsFor,
  type ReportDefinition,
} from 'src/domains/reports/report-registry';
import type { ReportData } from 'src/domains/reports/report-data.types';
import type { ReportDatePreset } from 'src/domains/reports/report-date-range';

/**
 * run_report: the AI Assistant runs any report in the Reports catalogue,
 * with the same figures as the Reports page. One tool covers best sellers,
 * top customers for a period, profit and loss, expenses, VAT, receivables,
 * payments, returns, discounts and every stock report, without a tool per
 * question. Its definition is shop-ai's (assistant.tools.ts there): each
 * turn sends the reports this person may run, and the ranges and row
 * limits below are the ones it offers.
 */

export const REPORT_RANGES: ReportDatePreset[] = [
  'today',
  'yesterday',
  'this_week',
  'last_7_days',
  'this_month',
  'last_month',
  'last_30_days',
  'last_90_days',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
];

/** Rows returned when the model doesn't ask for a number. */
export const REPORT_ROWS_DEFAULT = 15;
export const REPORT_ROWS_MAX = 50;

const runnable = (reports: readonly ReportDefinition[]) =>
  reports.filter((r) => r.available !== false);

/** The reports this person may run, as the Reports page offers them. */
export function runnableReportsFor(
  permissions: readonly string[],
): ReportDefinition[] {
  return runnable(reportsFor(permissions));
}

/**
 * A report as it ran: the first rows up to the limit (each with the ids its
 * linked names need), every row counted, the columns with their links and
 * money flags, the totals and the report's own empty message. shop-ai lays
 * it out for the model (its shapeReport): names as markdown links, the
 * empty note, the page that shows all of it.
 */
export function rawReport(
  definition: ReportDefinition,
  data: ReportData,
  limit: number,
) {
  return {
    key: definition.key,
    title: definition.title,
    basis: definition.basis ?? null,
    period: data.period ?? null,
    asOf: data.asOf ?? null,
    columns: data.columns.map((c) => ({
      field: c.field,
      title: c.title,
      ...(c.money ? { money: true } : {}),
      ...(c.linkTo
        ? {
            linkTo: {
              hrefBase: c.linkTo.hrefBase,
              idField: c.linkTo.idField,
              ...(c.linkTo.hrefField ? { hrefField: c.linkTo.hrefField } : {}),
            },
          }
        : {}),
    })),
    rows: data.rows.slice(0, limit),
    rowCount: data.rows.length,
    totals: data.totals ?? null,
    emptyMessage: data.emptyMessage ?? null,
  };
}
