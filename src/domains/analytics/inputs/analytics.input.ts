export type DashboardRangeArgs = {
  companyId: string;
  storeId?: string | null;
  from: Date;
  to: Date;
};

export type Delta = {
  current: number;
  previous: number;
  change: number;
  changePct: number | null;
};

export type CardsResult = {
  totalSalesMinor: number; // integer minor units
  totalOrders: number;
  newCustomers: number;
  webVisits: number;

  /** The store's configured currency (stores.defaultCurrency) — every
   * *Minor figure on this result is denominated in it. */
  currency: string;

  deltas: {
    totalSalesMinor: Delta;
    totalOrders: Delta;
    newCustomers: Delta;
    webVisits: Delta;
  };

  previousRange: { from: string; to: string };
};

export type RecentOrderItemPreview = {
  imageUrl: string | null;
  productName: string | null;
  category: string | null; // first category only
  price: string | null; // variant/default variant price (numeric->string)
  currency: string | null;
};

export type RecentOrderRow = {
  id: string;
  orderNumber: string;
  status: string;
  channel: string | null;
  currency: string | null;
  totalMinor: number;
  createdAt: string;
  paidAt: string | null;
  itemsPreview: RecentOrderItemPreview[]; // usually render first 1–3
};

export type GrossSalesCardsResult = {
  grossSalesMinor: number;
  fulfilledOrders: number;
  onHoldOrders: number;
  totalOrders: number;
  /** VAT on issued invoices in range. Not a slice of grossSalesMinor — see
   * VatSummaryResult for why the two populations differ. */
  vatAmountMinor: number;
  /** The store's configured currency (stores.defaultCurrency). */
  currency: string;
  deltas: {
    grossSalesMinor: Delta;
    fulfilledOrders: Delta;
    onHoldOrders: Delta;
    totalOrders: Delta;
    vatAmountMinor: Delta;
  };
  previousRange: { from: string; to: string };
};

export type VatRateBreakdownRow = {
  taxName: string;
  rateBps: number;
  /** Net (ex-VAT) value of lines taxed at this rate. */
  taxableBaseMinor: number;
  taxMinor: number;
};

/**
 * VAT is reported on **issued invoices**, not fulfilled orders: the tax point
 * is invoice issuance, so `issuedAt` drives the date filter.
 *
 * Deliberately excludes `type = 'credit_note'`. Credit notes are an unbuilt
 * placeholder — the enum value exists but no service logic branches on it,
 * `InvoiceTotalsService` rejects negative amounts, and balances are clamped
 * with `Math.max(x, 0)`. So there is no sign convention to net against yet.
 * Excluding them fails safe: a visible omission beats silently adding a
 * credit note's VAT as if it were a sale. Revisit when credit notes ship.
 */
export type VatSummaryResult = {
  vatAmountMinor: number;
  /** Net of VAT — the taxable base. */
  netAmountMinor: number;
  /** Invoiced total including VAT. */
  grossAmountMinor: number;
  invoiceCount: number;
  byRate: VatRateBreakdownRow[];
  /** The store's configured currency (stores.defaultCurrency). */
  currency: string;
  deltas: { vatAmountMinor: Delta };
  previousRange: { from: string; to: string };
};

export type LatestPaymentRow = {
  id: string;
  createdAt: string;
  status: string;
  method: string;
  provider: string | null;
  currency: string;
  amountMinor: number;

  reference: string | null;
  providerRef: string | null;

  receivedAt: string | null;
  confirmedAt: string | null;

  invoiceId: string | null;
  invoiceNumber: string | null;

  orderId: string | null;
  orderNumber: string | null;

  taxMinor: number; // from paid invoice only
  invoiceTotalMinor: number | null; // optional if you want it
};

export type OverviewResult = {
  pageViews: number;
  visits: number;
  pagesPerVisit: number;
  bounceRate: number;

  orders: number | null;
  revenue: number | null;
  conversionRate: number | null;
  aov: number | null;
};

export type OverviewWithDelta = OverviewResult & {
  deltas: {
    pageViews: Delta;
    visits: Delta;
    pagesPerVisit: Delta;
    bounceRate: Delta;
  };
  previousRange: { from: string; to: string };
};

export type ArAgingBuckets = {
  /** Due date in the future. */
  currentMinor: number;
  d1to30Minor: number;
  d31to60Minor: number;
  d61to90Minor: number;
  d90PlusMinor: number;
  /**
   * Balance on invoices with no `due_at` recorded, so it cannot be aged.
   * Kept separate rather than folded into `currentMinor`: most invoices in
   * production have no due date, and calling that "current" would imply
   * nothing is overdue.
   */
  noDueDateMinor: number;
};

export type AccountsReceivableRow = ArAgingBuckets & {
  customerId: string | null;
  customerName: string;
  outstandingMinor: number;
  invoiceCount: number;
  oldestDueAt: string | null;
  currency: string;
};

/**
 * Outstanding balances per customer, from unpaid invoices.
 *
 * Uses the same `['issued', 'partially_paid']` unpaid definition as
 * `InvoiceService.getInvoiceStatusSummary`, so the total here reconciles with
 * the dashboard's Outstanding Invoices card. Excludes credit notes for the
 * reason given on VatSummaryResult; because `balanceMinor` is clamped
 * non-negative at write time, no per-customer netting is required.
 *
 * This is a current-state snapshot — "owed right now" — so it is not scoped
 * to a date range.
 */
export type AccountsReceivableResult = {
  rows: AccountsReceivableRow[];
  totals: ArAgingBuckets & {
    outstandingMinor: number;
    customerCount: number;
    invoiceCount: number;
    /** The store's configured currency (stores.defaultCurrency). */
    currency: string;
  };
};
