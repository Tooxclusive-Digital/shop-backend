/**
 * The shape every report returns when run on screen.
 *
 * One contract for all of them so the frontend renders any report from
 * its columns rather than needing a bespoke table per report, and so a
 * report added later needs no frontend change to display.
 */

export type ReportColumnAlign = 'left' | 'right';

export type ReportColumn = {
  field: string;
  title: string;
  /** Right-aligned by convention for money and counts. */
  align?: ReportColumnAlign;
  /** Marks money columns so the client can style them consistently. */
  money?: boolean;
};

export type ReportRow = Record<string, string | number | null>;

export type ReportData = {
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Footer row, keyed like a row. Null when a total is meaningless. */
  totals?: ReportRow | null;
  /** The window the figures cover, echoed back for the header line. */
  period?: { from: string; to: string } | null;
  /**
   * For snapshot reports: the moment the figures describe, ISO date.
   * A snapshot has no period, so this is what its header states instead.
   */
  asOf?: string | null;
  /** Shown in place of an empty table, so it can explain itself. */
  emptyMessage?: string;
};

export type ReportQuery = {
  companyId: string;
  /**
   * IANA zone the report is read in, from companies.timezone.
   *
   * Day grouping must use the same zone the date range implies, or a row
   * timestamped just after local midnight lands in the previous day while
   * still being inside the range — the filter and the grouping would
   * disagree with each other.
   */
  timezone?: string;
  from?: string;
  to?: string;
  storeId?: string;
  customerId?: string;
  locationId?: string;
};
