import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { customers, invoices } from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { ExportUtil } from 'src/infrastructure/exports/export.util';
import type { ReportData, ReportQuery } from '../report-data.types';

type Col = { field: string; title: string };
type Format = 'csv' | 'excel';

function fmtMinor(minor: number | string | null): string {
  const n = Number(minor ?? 0);
  return (n / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function today(): string {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Aging buckets, in days past due. These are the conventional bands —
 * matching what an accounts team already reads in Zoho or Sage means the
 * numbers can be compared without translation.
 */
const BUCKETS = [
  { key: 'current', label: 'Current', min: -Infinity, max: 0 },
  { key: 'd1_30', label: '1–30 days', min: 1, max: 30 },
  { key: 'd31_60', label: '31–60 days', min: 31, max: 60 },
  { key: 'd61_90', label: '61–90 days', min: 61, max: 90 },
  { key: 'd90_plus', label: '90+ days', min: 91, max: Infinity },
] as const;

function bucketFor(daysOverdue: number) {
  return (
    BUCKETS.find((b) => daysOverdue >= b.min && daysOverdue <= b.max) ??
    BUCKETS[0]
  );
}

/**
 * Accounts receivable reporting.
 *
 * Aging is a snapshot, not a period report: it answers "what is owed to
 * us right now", so it takes no date range. Re-running it next week gives
 * different numbers by design — the file a client was sent is a statement
 * of that moment, not something that can be reproduced later.
 */
@Injectable()
export class ReceivablesReportService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
  ) {}

  private async exportAndUpload(
    rows: Record<string, unknown>[],
    columns: Col[],
    filenameBase: string,
    companyId: string,
    format: Format,
  ) {
    if (!rows.length) {
      throw new BadRequestException(`No data available for ${filenameBase}`);
    }

    const filePath =
      format === 'excel'
        ? await ExportUtil.exportToExcel(rows, columns, filenameBase)
        : ExportUtil.exportToCSV(rows, columns, filenameBase);

    return this.aws.uploadFilePath(
      filePath,
      companyId,
      'report',
      'receivables',
    );
  }

  /**
   * Every invoice still carrying a balance, with its age.
   *
   * Only `issued` and `partially_paid` count as outstanding: drafts are
   * not yet owed, `paid` has nothing left, and `void` was cancelled.
   * Credit notes are excluded here and reported separately — including
   * them would net balances down and hide what is actually overdue.
   */
  private async outstandingInvoices(companyId: string, storeId?: string) {
    const where = [
      eq(invoices.companyId, companyId),
      inArray(invoices.status, ['issued', 'partially_paid'] as const),
      eq(invoices.type, 'invoice'),
      isNotNull(invoices.issuedAt),
      sql`${invoices.balanceMinor} > 0`,
    ];
    if (storeId) where.push(eq(invoices.storeId, storeId));

    return this.db
      .select({
        invoiceId: invoices.id,
        number: invoices.number,
        currency: invoices.currency,
        issuedAt: invoices.issuedAt,
        dueAt: invoices.dueAt,
        totalMinor: invoices.totalMinor,
        paidMinor: invoices.paidMinor,
        balanceMinor: invoices.balanceMinor,
        customerId: invoices.customerId,
        customerFirstName: customers.firstName,
        customerLastName: customers.lastName,
        customerCompany: customers.companyName,
        // Invoices are written with customer_id null in production, so
        // the issuance-time snapshot is the only reliable name source.
        snapshotName: sql<string>`nullif(trim(${invoices.customerSnapshot} ->> 'name'), '')`,
        customerEmail: customers.billingEmail,
      })
      .from(invoices)
      .leftJoin(customers, eq(customers.id, invoices.customerId))
      .where(and(...where));
  }

  /** Prefers the trading name; falls back to the contact's own name. */
  private customerLabel(r: {
    snapshotName?: string | null;
    customerCompany: string | null;
    customerFirstName: string | null;
    customerLastName: string | null;
  }) {
    return (
      r.snapshotName ||
      r.customerCompany ||
      [r.customerFirstName, r.customerLastName].filter(Boolean).join(' ') ||
      'Unknown customer'
    );
  }

  /**
   * How rows are collapsed into one customer.
   *
   * Prefers the customer id: grouping on the name alone split the same
   * customer whenever the snapshot spelling differed ("MARY UDOH" vs
   * "Mary Udoh"), dividing one balance across two rows so a finance lead
   * chased two smaller debts instead of one real one.
   *
   * Falls back to the name because some invoices legitimately have no
   * customer id — their customer was deleted after the order was placed.
   */
  private customerKey(r: {
    customerId?: string | null;
    snapshotName?: string | null;
    customerCompany: string | null;
    customerFirstName: string | null;
    customerLastName: string | null;
  }) {
    return r.customerId ?? this.customerLabel(r);
  }

  private daysOverdue(dueAt: Date | string | null, asOf: Date) {
    // An invoice with no due date is treated as due on issue, so it ages
    // rather than sitting permanently in "Current" and disappearing from
    // the chase list.
    if (!dueAt) return 0;
    const due = new Date(dueAt).getTime();
    return Math.floor((asOf.getTime() - due) / 86_400_000);
  }

  /**
   * One row per customer, balances spread across aging buckets.
   * The report a finance lead opens first: who owes us, and how late.
   */
  async exportArAgingSummary(
    companyId: string,
    opts?: { storeId?: string; format?: Format },
  ) {
    const format = opts?.format ?? 'csv';
    const asOf = new Date();
    const invoiceRows = await this.outstandingInvoices(
      companyId,
      opts?.storeId,
    );

    const byCustomer = new Map<string, Record<string, any>>();

    for (const r of invoiceRows) {
      // Keyed on the resolved label, not customerId: invoices are written
      // with customer_id null in production, so keying on the id would
      // collapse every customer into a single "unknown" row.
      const key = this.customerKey(r);
      if (!byCustomer.has(key)) {
        byCustomer.set(key, {
          customerId: r.customerId ?? '',
          customer: this.customerLabel(r),
          email: r.customerEmail ?? '',
          currency: r.currency,
          current: 0,
          d1_30: 0,
          d31_60: 0,
          d61_90: 0,
          d90_plus: 0,
          totalMinor: 0,
        });
      }

      const row = byCustomer.get(key)!;
      const bucket = bucketFor(this.daysOverdue(r.dueAt, asOf));
      const balance = Number(r.balanceMinor ?? 0);

      row[bucket.key] += balance;
      row.totalMinor += balance;
    }

    // Largest debt first — that is the order it gets actioned in.
    const rows = [...byCustomer.values()]
      .sort((a, b) => b.totalMinor - a.totalMinor)
      .map((r) => ({
        customer: r.customer,
        email: r.email,
        currency: r.currency,
        current: fmtMinor(r.current),
        d1_30: fmtMinor(r.d1_30),
        d31_60: fmtMinor(r.d31_60),
        d61_90: fmtMinor(r.d61_90),
        d90_plus: fmtMinor(r.d90_plus),
        total: fmtMinor(r.totalMinor),
      }));

    const columns: Col[] = [
      { field: 'customer', title: 'Customer' },
      { field: 'email', title: 'Email' },
      { field: 'currency', title: 'Currency' },
      { field: 'current', title: 'Current' },
      { field: 'd1_30', title: '1-30 Days' },
      { field: 'd31_60', title: '31-60 Days' },
      { field: 'd61_90', title: '61-90 Days' },
      { field: 'd90_plus', title: '90+ Days' },
      { field: 'total', title: 'Total Outstanding' },
    ];

    return this.exportAndUpload(
      rows,
      columns,
      `ar-aging-summary-${today()}`,
      companyId,
      format,
    );
  }

  /**
   * One row per outstanding invoice. The chase list — summary says who,
   * this says which invoices and how late each one is.
   */
  async exportArAgingDetails(
    companyId: string,
    opts?: { storeId?: string; customerId?: string; format?: Format },
  ) {
    const format = opts?.format ?? 'csv';
    const asOf = new Date();
    let invoiceRows = await this.outstandingInvoices(companyId, opts?.storeId);

    if (opts?.customerId) {
      invoiceRows = invoiceRows.filter((r) => r.customerId === opts.customerId);
    }

    const rows = invoiceRows
      .map((r) => {
        const overdue = this.daysOverdue(r.dueAt, asOf);
        return {
          _sort: overdue,
          number: r.number ?? '',
          customerId: r.customerId ?? '',
          customer: this.customerLabel(r),
          issuedAt: fmtDate(r.issuedAt),
          dueAt: fmtDate(r.dueAt),
          daysOverdue: overdue > 0 ? String(overdue) : '0',
          bucket: bucketFor(overdue).label,
          currency: r.currency,
          total: fmtMinor(r.totalMinor),
          paid: fmtMinor(r.paidMinor),
          balance: fmtMinor(r.balanceMinor),
        };
      })
      // Most overdue first.
      .sort((a, b) => b._sort - a._sort)
      .map(({ _sort, ...rest }) => rest);

    const columns: Col[] = [
      { field: 'number', title: 'Invoice' },
      { field: 'customer', title: 'Customer' },
      { field: 'issuedAt', title: 'Issued' },
      { field: 'dueAt', title: 'Due' },
      { field: 'daysOverdue', title: 'Days Overdue' },
      { field: 'bucket', title: 'Aging Bucket' },
      { field: 'currency', title: 'Currency' },
      { field: 'total', title: 'Invoice Total' },
      { field: 'paid', title: 'Paid' },
      { field: 'balance', title: 'Balance' },
    ];

    return this.exportAndUpload(
      rows,
      columns,
      `ar-aging-details-${today()}`,
      companyId,
      format,
    );
  }

  // ------------------------------------------------------------------
  // On-screen tables.
  //
  // Aging is a snapshot: it answers "what is owed right now", so these
  // ignore the date range the filter bar sends rather than pretending to
  // apply it.
  // ------------------------------------------------------------------

  /** One row per customer, balances across aging buckets, with totals. */
  async arAgingSummaryData(q: ReportQuery): Promise<ReportData> {
    const asOf = new Date();
    const rows = await this.outstandingInvoices(q.companyId, q.storeId);

    const byCustomer = new Map<
      string,
      { customer: string; invoices: number } & Record<string, number | string>
    >();

    for (const r of rows) {
      // Keyed on the resolved label, not customerId: invoices are written
      // with customer_id null in production, so keying on the id would
      // collapse every customer into a single "unknown" row.
      const key = this.customerKey(r);
      let entry = byCustomer.get(key);
      if (!entry) {
        entry = {
          customerId: r.customerId ?? '',
          customer: this.customerLabel(r),
          invoices: 0,
          owing: 0,
        };
        for (const b of BUCKETS) entry[b.key] = 0;
        byCustomer.set(key, entry);
      }
      const balance = Number(r.balanceMinor ?? 0) / 100;
      const bucket = bucketFor(this.daysOverdue(r.dueAt, asOf));
      entry.invoices += 1;
      entry.owing = (entry.owing as number) + balance;
      entry[bucket.key] = (entry[bucket.key] as number) + balance;
    }

    const mapped = [...byCustomer.values()].sort(
      (a, b) => (b.owing as number) - (a.owing as number),
    );

    const totals: Record<string, number | string> = {
      customer: 'Total',
      invoices: mapped.reduce((s, r) => s + r.invoices, 0),
      owing: mapped.reduce((s, r) => s + (r.owing as number), 0),
    };
    for (const b of BUCKETS) {
      totals[b.key] = mapped.reduce((s, r) => s + (r[b.key] as number), 0);
    }

    return {
      columns: [
        {
          field: 'customer',
          title: 'Customer',
          linkTo: { hrefBase: '/customers', idField: 'customerId' },
        },
        { field: 'invoices', title: 'Invoices', align: 'right' },
        { field: 'owing', title: 'Owing', align: 'right', money: true },
        ...BUCKETS.map((b) => ({
          field: b.key,
          title: b.label,
          align: 'right' as const,
          money: true,
        })),
      ],
      rows: mapped,
      totals,
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'Nothing is currently outstanding.',
    };
  }

  /** Every open invoice, with its own age. */
  async arAgingDetailsData(q: ReportQuery): Promise<ReportData> {
    const asOf = new Date();
    let rows = await this.outstandingInvoices(q.companyId, q.storeId);
    if (q.customerId) rows = rows.filter((r) => r.customerId === q.customerId);

    const mapped = rows
      .map((r) => {
        const days = this.daysOverdue(r.dueAt, asOf);
        return {
          customerId: r.customerId ?? '',
          customer: this.customerLabel(r),
          number: r.number ?? '—',
          issued: r.issuedAt
            ? new Date(r.issuedAt).toISOString().slice(0, 10)
            : '',
          due: r.dueAt ? new Date(r.dueAt).toISOString().slice(0, 10) : '—',
          total: Number(r.totalMinor ?? 0) / 100,
          paid: Number(r.paidMinor ?? 0) / 100,
          balance: Number(r.balanceMinor ?? 0) / 100,
          age: bucketFor(days).label,
          days,
        };
      })
      .sort((a, b) => b.days - a.days);

    return {
      columns: [
        {
          field: 'customer',
          title: 'Customer',
          linkTo: { hrefBase: '/customers', idField: 'customerId' },
        },
        { field: 'number', title: 'Invoice' },
        { field: 'issued', title: 'Issued' },
        { field: 'due', title: 'Due' },
        { field: 'total', title: 'Total', align: 'right', money: true },
        { field: 'paid', title: 'Paid', align: 'right', money: true },
        { field: 'balance', title: 'Balance', align: 'right', money: true },
        { field: 'age', title: 'Age' },
        { field: 'days', title: 'Days overdue', align: 'right' },
      ],
      rows: mapped,
      totals: {
        customer: 'Total',
        number: '',
        issued: '',
        due: '',
        total: mapped.reduce((s, r) => s + r.total, 0),
        paid: mapped.reduce((s, r) => s + r.paid, 0),
        balance: mapped.reduce((s, r) => s + r.balance, 0),
        age: '',
        days: '',
      },
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'Nothing is currently outstanding.',
    };
  }

  /** Balance per customer, without the bucket breakdown. */
  async customerBalanceSummaryData(q: ReportQuery): Promise<ReportData> {
    const rows = await this.outstandingInvoices(q.companyId, q.storeId);

    const byCustomer = new Map<
      string,
      {
        customer: string;
        invoices: number;
        invoiced: number;
        paid: number;
        balance: number;
      }
    >();

    for (const r of rows) {
      // Keyed on the resolved label, not customerId: invoices are written
      // with customer_id null in production, so keying on the id would
      // collapse every customer into a single "unknown" row.
      const key = this.customerKey(r);
      const entry = byCustomer.get(key) ?? {
        customerId: r.customerId ?? '',
        customer: this.customerLabel(r),
        invoices: 0,
        invoiced: 0,
        paid: 0,
        balance: 0,
      };
      entry.invoices += 1;
      entry.invoiced += Number(r.totalMinor ?? 0) / 100;
      entry.paid += Number(r.paidMinor ?? 0) / 100;
      entry.balance += Number(r.balanceMinor ?? 0) / 100;
      byCustomer.set(key, entry);
    }

    const mapped = [...byCustomer.values()].sort(
      (a, b) => b.balance - a.balance,
    );

    return {
      columns: [
        {
          field: 'customer',
          title: 'Customer',
          linkTo: { hrefBase: '/customers', idField: 'customerId' },
        },
        { field: 'invoices', title: 'Invoices', align: 'right' },
        { field: 'invoiced', title: 'Invoiced', align: 'right', money: true },
        { field: 'paid', title: 'Paid', align: 'right', money: true },
        { field: 'balance', title: 'Balance', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        customer: 'Total',
        invoices: mapped.reduce((s, r) => s + r.invoices, 0),
        invoiced: mapped.reduce((s, r) => s + r.invoiced, 0),
        paid: mapped.reduce((s, r) => s + r.paid, 0),
        balance: mapped.reduce((s, r) => s + r.balance, 0),
      },
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'No customer has an outstanding balance.',
    };
  }
}
