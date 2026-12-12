/**
 * The catalogue of available reports.
 *
 * Exists so the admin UI can enumerate reports rather than hardcoding a
 * menu that drifts from what the backend actually implements, and so a
 * new report is one entry plus a service method rather than changes in
 * three places.
 *
 * Grouped the way a finance team thinks, not the way the code is
 * organised — a merchant looking for AR aging does not care that it
 * lives in the billing domain.
 */

export type ReportGroup =
  | 'sales'
  | 'expenses'
  | 'receivables'
  | 'payments'
  | 'catalog'
  | 'inventory'
  | 'tax';

/**
 * Period reports cover a date range and require from/to. Snapshot reports
 * describe a moment — stock on hand, balances as of today — and a date
 * range is meaningless for them. The UI uses this to decide whether to
 * show a date picker at all.
 */
export type ReportKind = 'period' | 'snapshot';

export type ReportDefinition = {
  key: string;
  title: string;
  description: string;
  group: ReportGroup;
  kind: ReportKind;
  /** Extra filters this report accepts, beyond company/store/date. */
  filters?: ReadonlyArray<'customerId' | 'locationId' | 'discountCodeId'>;

  /**
   * What the figures are measured against, shown under the report title.
   *
   * Two reports over the same dates can disagree legitimately — sales by
   * issue date will not match sales by fulfilment date — so the basis is
   * stated on the report rather than left for the reader to assume.
   *
   * Phrased as a bare noun ("Invoice Issue Date"), not a sentence
   * fragment: it is rendered as a labelled field, so a leading "By"
   * would read twice.
   */
  basis?: string;

  /**
   * The date range a period report opens on, when this month isn't the
   * right default: a sales rate wants a full 30 days, not the 3 days
   * since the 1st.
   */
  defaultPreset?: '30d';

  /**
   * False while a report is defined but not yet implemented.
   *
   * The registry doubles as the roadmap, so entries land here before the
   * service exists. Without this the UI advertised reports that threw
   * "not available yet" on click — the definition is useful, offering it
   * as runnable is not.
   */
  available?: boolean;
};

export const REPORT_REGISTRY: readonly ReportDefinition[] = [
  // ---- Receivables -------------------------------------------------
  {
    key: 'ar_aging_summary',
    basis: 'Invoice Due Date',
    title: 'AR Aging Summary',
    description:
      'Outstanding balances per customer, bucketed by how overdue they are.',
    group: 'receivables',
    kind: 'snapshot',
  },
  {
    key: 'ar_aging_details',
    basis: 'Invoice Due Date',
    title: 'AR Aging Details',
    description: 'Every unpaid invoice with its age and outstanding balance.',
    group: 'receivables',
    kind: 'snapshot',
    filters: ['customerId'],
  },
  {
    key: 'customer_balance_summary',
    basis: 'Outstanding Balances',
    title: 'Customer Balance Summary',
    description: 'Invoiced, paid and outstanding totals per customer.',
    group: 'receivables',
    kind: 'snapshot',
  },
  {
    key: 'invoice_details',
    basis: 'Invoice Issue Date',
    title: 'Invoice Details',
    description: 'Every invoice issued in the period, with status and totals.',
    group: 'receivables',
    kind: 'period',
    filters: ['customerId'],
  },
  {
    key: 'credit_note_details',
    basis: 'Credit Note Issue Date',
    title: 'Credit Note Details',
    description: 'Credit notes issued in the period and what they offset.',
    group: 'receivables',
    kind: 'period',
    filters: ['customerId'],
  },

  // ---- Payments ----------------------------------------------------
  {
    key: 'payments_received',
    basis: 'Payment Received Date',
    title: 'Payments Received',
    description:
      'Payments in the period and the invoices they were applied to.',
    group: 'payments',
    kind: 'period',
    filters: ['customerId', 'locationId'],
  },
  {
    key: 'payments_by_account',
    basis: 'Payment Received Date',
    title: 'Payments by Account',
    description:
      'Money received in the period, by the bank account it went into.',
    group: 'payments',
    kind: 'period',
  },
  {
    key: 'time_to_get_paid',
    basis: 'Invoice Issue Date',
    title: 'Time to Get Paid',
    description:
      'Average days between issuing an invoice and being paid in full.',
    group: 'payments',
    kind: 'period',
  },

  // ---- Sales -------------------------------------------------------
  {
    key: 'sales_summary',
    basis: 'Invoice Issue Date',
    title: 'Sales Summary',
    description:
      'Each sale in the period with its invoice, order, discount and tax.',
    group: 'sales',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'gross_profit',
    // Fulfilment date, not invoice issue date: cost is snapshotted onto
    // the order line at the moment of sale, and an unfulfilled order can
    // still be cancelled. Stated on the report because it will
    // legitimately disagree with Sales Summary, which is invoice-based.
    basis: 'Fulfilment Date',
    title: 'Profit per Item',
    // Plain words on purpose: "revenue less cost of goods" is the
    // accounting term, and a merchant should not need it to read their
    // own numbers. Nothing appended either — the missing-cost caveat is
    // about the data, and the report's own `note` states it where a
    // merchant is actually reading the figures.
    description: 'What you sold, minus what it cost you.',
    group: 'sales',
    kind: 'period',
  },
  {
    key: 'profit_and_loss',
    // Fulfilled orders only, dated by when they were fulfilled. An order
    // that has not shipped can still be cancelled, so it is not profit
    // yet — see profitAndLoss().
    basis: 'Fulfilment Date',
    title: 'Profit & Loss',
    description: 'What you made, what it cost, and what is left.',
    group: 'expenses',
    kind: 'period',
  },
  // ---- Expenses ----------------------------------------------------
  {
    key: 'expense_summary',
    // The day the merchant says the money went out, which is the only
    // date an expense has — there is no issue/due distinction to pick
    // between, unlike an invoice.
    basis: 'Date Spent',
    title: 'Expenses by Category',
    description: 'Where the money went, biggest first.',
    group: 'expenses',
    kind: 'period',
  },
  {
    key: 'expense_details',
    basis: 'Date Spent',
    title: 'Expense Details',
    description: 'Every expense recorded in the period.',
    group: 'expenses',
    kind: 'period',
  },
  {
    key: 'sales_by_item',
    basis: 'Invoice Issue Date',
    title: 'Sales by Item',
    description: 'Units and revenue per product, ranked.',
    group: 'sales',
    kind: 'period',
  },
  {
    key: 'sales_by_customer',
    basis: 'Invoice Issue Date',
    title: 'Sales by Customer',
    description: 'Orders and revenue per customer, ranked.',
    group: 'sales',
    kind: 'period',
    filters: ['customerId'],
  },
  {
    key: 'discount_usage',
    basis: 'Invoice Issue Date',
    title: 'Discounts Given',
    description:
      'Every discounted invoice, how much came off, and how deep the discount went.',
    group: 'sales',
    kind: 'period',
  },
  // Phase 5 of docs/pos-gaps/refund-plan.md: returns reporting.
  {
    key: 'returns_summary',
    basis: 'Return Requested Date',
    title: 'Returns Summary',
    description:
      'Return rate against sales for the period, and how much of it resolved to a refund versus an exchange.',
    group: 'sales',
    kind: 'period',
  },
  {
    key: 'return_reasons',
    basis: 'Return Requested Date',
    title: 'Top Return Reasons',
    description:
      'Why items come back, ranked by how often each reason is given.',
    group: 'sales',
    kind: 'period',
  },

  // ---- Tax ---------------------------------------------------------
  {
    key: 'tax_summary',
    basis: 'Invoice Issue Date — the tax point',
    title: 'Tax Summary',
    description: 'Tax collected per rate for the period.',
    group: 'tax',
    kind: 'period',
  },

  // ---- Existing services, surfaced here so the UI lists everything --
  {
    key: 'stock_snapshot',
    basis: 'Current Stock on Hand',
    title: 'Stock on Hand',
    description:
      'Current quantity per variant and location, and what is in transit.',
    group: 'inventory',
    kind: 'snapshot',
    filters: ['locationId'],
  },
  {
    key: 'low_stock',
    basis: 'Against Safety Stock Levels',
    title: 'Low Stock',
    description: 'Variants at or below their reorder threshold.',
    group: 'inventory',
    kind: 'snapshot',
    filters: ['locationId'],
  },
  {
    key: 'stock_movements',
    basis: 'Movement Date',
    title: 'Stock Movements',
    description: 'Every inventory movement in the period.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'stock_valuation',
    basis: 'Current Stock on Hand',
    title: 'Stock Valuation',
    description:
      'What your stock is worth, in transit included: what it would sell for and what it cost you.',
    group: 'inventory',
    kind: 'snapshot',
    filters: ['locationId'],
  },
  {
    key: 'dead_stock',
    basis: 'No Movement in the Period',
    title: 'Dead Stock',
    description: 'Stock holding value that has not moved and is tying up cash.',
    group: 'inventory',
    kind: 'snapshot',
  },
  {
    // Keyed stock_period from when it was the Stock Period Summary, so
    // links to it keep working.
    key: 'stock_period',
    basis: 'Movement Date',
    title: 'Stock Movement Summary',
    description:
      'Opening and closing stock, and what changed it: sales, returns, transfers and adjustments.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'stock_in_transit',
    basis: 'Dispatched, Not Yet Received',
    title: 'Stock in Transit',
    description:
      'Stock on the road between locations: how much, for how long, and its value.',
    group: 'inventory',
    kind: 'snapshot',
    filters: ['locationId'],
  },
  {
    key: 'transfer_summary',
    basis: 'Transfer Created Date',
    title: 'Transfer Summary',
    description:
      'Each transfer line: asked for, sent, received, damaged and settled, and how long it took.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'stock_cover',
    basis: 'Sales in the Period',
    title: 'Days of Cover',
    description:
      'How long each item lasts at each location at the rate it sells, and what to move in or buy to last as long again.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
    defaultPreset: '30d',
  },
  {
    key: 'stock_rebalance',
    basis: 'Sales in the Period',
    title: 'Rebalance Suggestions',
    description:
      'Stock to move from locations with spare to those running short, before buying more. Start each transfer from here.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
    defaultPreset: '30d',
  },
  {
    key: 'stock_count_variance',
    basis: 'Count Applied Date',
    title: 'Stock Count Variance',
    description:
      'Each counted item against what the system had, and what the differences cost.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'stock_losses',
    basis: 'Removed or Written-off Date',
    title: 'Stock Losses',
    description:
      'Stock removed by hand or written off in transit, by reason: damaged, lost or stolen, own use and count corrections, with what it cost.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'oversold_stock',
    basis: 'Sale Synced Date',
    title: 'Oversold Stock',
    description:
      'Till sales made offline that went through after the stock had run out, and what each location is short now.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'dispatch_summary',
    basis: 'Dispatch Date',
    title: 'Dispatch Summary',
    description: 'Orders dispatched in the period and where they went.',
    group: 'inventory',
    kind: 'period',
  },
  {
    key: 'delivery_details',
    basis: 'Delivery Created Date',
    title: 'Delivery Details',
    description:
      'Each delivery by your riders: who took it, how long it took, how it was confirmed and any failed attempts.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'delivery_riders',
    basis: 'Delivered or Failed Date',
    title: 'Deliveries by Rider',
    description:
      'Per rider: deliveries made, failed attempts, delivered first time and how long deliveries took.',
    group: 'inventory',
    kind: 'period',
    filters: ['locationId'],
  },
  {
    key: 'products_export',
    basis: 'Current Catalogue',
    title: 'Product Export',
    description: 'Full product and variant catalogue.',
    group: 'catalog',
    kind: 'snapshot',
  },
] as const;

export const REPORT_KEYS = REPORT_REGISTRY.map((r) => r.key);

/**
 * Look up a report, accepting either spelling of its key.
 *
 * Keys are snake_case internally (they map to service methods), but URLs
 * read better hyphenated — /reports/ar-aging-summary. Normalising here
 * rather than renaming the keys means one lookup understands both, so
 * links that already use underscores keep resolving.
 */
export function findReport(key: string): ReportDefinition | undefined {
  const normalised = key.replace(/-/g, '_');
  return REPORT_REGISTRY.find((r) => r.key === normalised);
}

/**
 * The permission that opens each group of reports, besides `reports.read`,
 * which opens every report.
 *
 * Split so a role can see one side of the catalogue only: an inventory
 * manager runs stock reports without seeing sales or receivables, and a
 * bookkeeper the reverse.
 */
export const REPORT_GROUP_PERMISSION: Record<
  ReportGroup,
  'reports.finance' | 'reports.inventory'
> = {
  sales: 'reports.finance',
  expenses: 'reports.finance',
  receivables: 'reports.finance',
  payments: 'reports.finance',
  tax: 'reports.finance',
  catalog: 'reports.inventory',
  inventory: 'reports.inventory',
};

/** Whether someone holding these permissions may run this report. */
export function canRunReport(
  permissions: readonly string[],
  report: Pick<ReportDefinition, 'group'>,
): boolean {
  return (
    permissions.includes('reports.read') ||
    permissions.includes(REPORT_GROUP_PERMISSION[report.group])
  );
}

/** The reports someone holding these permissions may run. */
export function reportsFor(permissions: readonly string[]): ReportDefinition[] {
  return REPORT_REGISTRY.filter((r) => canRunReport(permissions, r));
}
