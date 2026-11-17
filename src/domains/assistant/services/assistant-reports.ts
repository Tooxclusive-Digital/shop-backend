import type OpenAI from 'openai';
import {
  REPORT_REGISTRY,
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
 * question.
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

// Common questions, pointed at the report that answers them, so the model
// doesn't have to infer it from titles alone.
const WHICH_REPORT = [
  'best-selling / top products → sales_by_item',
  'top customers for a period → sales_by_customer',
  'profit, profit and loss → profit_and_loss (gross_profit for margins by item)',
  'expenses → expense_summary (expense_details for each expense)',
  'VAT, tax collected → tax_summary',
  'who owes us, unpaid invoices by age → ar_aging_summary (ar_aging_details per invoice); balances → customer_balance_summary',
  'payments received → payments_received; how fast customers pay → time_to_get_paid',
  'returns → returns_summary, return_reasons; discounts used → discount_usage',
  'stock value → stock_valuation; stock on hand (optionally at one location) → stock_snapshot; slow sellers → dead_stock',
  'stock in and out → stock_movements, stock_period; transfers → transfer_summary; dispatches → dispatch_summary',
].join('; ');

/** The run_report tool, listing only the given reports. */
export function runReportSchema(
  reports: readonly ReportDefinition[] = runnable(REPORT_REGISTRY),
): OpenAI.Chat.Completions.ChatCompletionTool {
  const catalogue = reports
    .map(
      (r) =>
        `${r.key} (${r.kind === 'snapshot' ? 'as of now' : 'for a period'}): ${r.title}. ${r.description}`,
    )
    .join('\n');

  return {
    type: 'function',
    function: {
      name: 'run_report',
      description:
        "Run one of the store's reports, the same figures as the Reports page, and get its rows and totals. " +
        `Use it whenever a question is answered by one of these (${WHICH_REPORT}). ` +
        'Money values are already in the store currency, never kobo. Names that open a record come already written as markdown links: keep them exactly as given, and never link a name that came without one. Link the report itself as [its title](its link): the link is a relative admin path, never add a domain. ' +
        'Period reports need a range (or from and to); snapshot reports describe right now and ignore the range.\n' +
        `Reports:\n${catalogue}`,
      parameters: {
        type: 'object',
        properties: {
          report: {
            type: 'string',
            enum: reports.map((r) => r.key),
            description: 'Which report to run.',
          },
          range: {
            type: 'string',
            enum: REPORT_RANGES,
            description:
              'The period, for period reports. Default this_month. Ignored by snapshot reports.',
          },
          from: {
            type: 'string',
            description:
              'Start date YYYY-MM-DD, for a period no range fits. Needs to as well; overrides range.',
          },
          to: {
            type: 'string',
            description: 'End date YYYY-MM-DD, with from.',
          },
          location: {
            type: 'string',
            description:
              'A location name, to filter reports that can be filtered by location (stock on hand, stock movements).',
          },
          limit: {
            type: 'number',
            description: `Rows to return, default ${REPORT_ROWS_DEFAULT}, max ${REPORT_ROWS_MAX}. Totals always cover every row.`,
          },
        },
        required: ['report'],
      },
    },
  };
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
