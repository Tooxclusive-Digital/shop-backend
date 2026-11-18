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
 * A report as the model gets it: titled, with its period, columns, the
 * first rows (each name linked where the report links it), the row count
 * and the totals, and the page that shows all of it.
 */
export function shapeReport(
  definition: ReportDefinition,
  data: ReportData,
  limit: number,
) {
  const linked = data.columns.filter((c) => c.linkTo);
  const rows = data.rows.slice(0, limit).map((row) => {
    const out: Record<string, unknown> = { ...row };
    // Linked names arrive as whole markdown links, so the model copies
    // them rather than pairing names with ids itself (it once gave an
    // unlinked name the next row's link).
    for (const column of linked) {
      const { hrefBase, idField } = column.linkTo!;
      const id = row[idField];
      delete out[idField];
      if (id && row[column.field]) {
        out[column.field] = `[${String(row[column.field])}](${hrefBase}/${id})`;
      }
    }
    return out;
  });

  return {
    report: definition.title,
    key: definition.key,
    basis: definition.basis ?? null,
    period: data.period ?? null,
    asOf: data.asOf ?? null,
    columns: data.columns.map((c) => ({
      field: c.field,
      title: c.title,
      ...(c.money ? { money: true } : {}),
    })),
    rows,
    rowCount: data.rows.length,
    truncated: data.rows.length > rows.length,
    totals: data.totals ?? null,
    ...(data.rows.length
      ? {}
      : {
          empty: data.emptyMessage ?? 'Nothing in this report for the period.',
        }),
    // A relative admin path: link it as [title](link), never a full URL.
    link: `/reports/${definition.key}`,
  };
}
