import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNotNull, lt } from 'drizzle-orm';
import { chromium } from 'playwright-chromium';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  invoiceBranding,
  invoices,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { ExportUtil } from 'src/infrastructure/exports/export.util';
import * as Handlebars from 'handlebars';
import { buildSalesCentaPoweredByFooter } from 'src/infrastructure/utils/salescenta-footer';
import { humanLabel } from '../report-labels';

type Col = { field: string; title: string };
type Format = 'csv' | 'excel' | 'pdf';

function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function fmtMinor(minor: number): string {
  return (minor / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function today(): string {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

const STATEMENT_TEMPLATE = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Helvetica Neue', Helvetica, sans-serif; font-size: 12px; color: #333; padding: 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 28px; border-bottom: 2px solid {{primaryColor}}; padding-bottom: 16px; }
    .brand { display: flex; flex-direction: column; gap: 4px; }
    .brand img { height: 48px; object-fit: contain; }
    .brand-name { font-size: 18px; font-weight: 700; color: {{primaryColor}}; }
    .brand-sub { font-size: 11px; color: #777; }
    .report-meta { text-align: right; }
    .report-title { font-size: 20px; font-weight: 700; color: #222; }
    .report-sub { font-size: 11px; color: #777; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    thead tr { background: {{primaryColor}}; }
    thead th { padding: 8px 10px; text-align: left; font-size: 11px; font-weight: 600; color: #fff; white-space: nowrap; }
    tbody tr:nth-child(even) { background: #f9f9f9; }
    tbody td { padding: 7px 10px; font-size: 11px; border-bottom: 1px solid #eee; word-break: break-word; }
    .section-header { margin: 20px 0 6px; font-size: 12px; font-weight: 700; color: #444; border-left: 3px solid {{primaryColor}}; padding-left: 8px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      {{#if logoUrl}}
        <img src="{{logoUrl}}" />
      {{else}}
        <div class="brand-name">{{companyName}}</div>
      {{/if}}
      <div class="brand-sub">{{companyName}}</div>
    </div>
    <div class="report-meta">
      <div class="report-title">Monthly Statement</div>
      <div class="report-sub">Period: {{dateRange}}</div>
      <div class="report-sub">Generated: {{generatedAt}}</div>
    </div>
  </div>

  <div class="section-header">Invoices Issued ({{invoiceRows.length}})</div>
  <table>
    <thead><tr>{{#each invoiceColumns}}<th>{{this}}</th>{{/each}}</tr></thead>
    <tbody>
      {{#each invoiceRows}}
        <tr>{{#each this}}<td>{{this}}</td>{{/each}}</tr>
      {{/each}}
    </tbody>
  </table>

  <div class="section-header">Payments Received ({{paymentRows.length}})</div>
  <table>
    <thead><tr>{{#each paymentColumns}}<th>{{this}}</th>{{/each}}</tr></thead>
    <tbody>
      {{#each paymentRows}}
        <tr>{{#each this}}<td>{{this}}</td>{{/each}}</tr>
      {{/each}}
    </tbody>
  </table>

  {{{footer}}}
</body>
</html>
`;

const compiledTemplate = Handlebars.compile(STATEMENT_TEMPLATE);

@Injectable()
export class InvoiceReportService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly aws: AwsService,
  ) {}

  private async getBranding(companyId: string) {
    const [[b], [co]] = await Promise.all([
      this.db
        .select({
          supplierName: invoiceBranding.supplierName,
          logoUrl: invoiceBranding.logoUrl,
          primaryColor: invoiceBranding.primaryColor,
        })
        .from(invoiceBranding)
        .where(eq(invoiceBranding.companyId, companyId))
        .limit(1)
        .execute(),
      this.db
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1)
        .execute(),
    ]);
    return {
      supplierName: b?.supplierName || co?.name || null,
      logoUrl: b?.logoUrl ?? null,
      primaryColor: b?.primaryColor ?? '#1a56db',
    };
  }

  private name(base: string, ...parts: (string | null | undefined)[]) {
    const clean = parts.filter(Boolean).map((p) =>
      String(p)
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\-]/g, ''),
    );
    return [base, ...clean, today()].join('_');
  }

  // Monthly (or any date-range) statement: every invoice issued in the
  // range, plus every succeeded payment received in the range — two
  // sections rather than one merged table, since an invoice issued this
  // month may be paid next month and vice versa.
  async exportMonthlyStatement(
    companyId: string,
    opts: { from: Date; to: Date; storeId?: string; format?: Format },
  ) {
    const format = opts.format ?? 'csv';

    const invoiceWhere = [
      eq(invoices.companyId, companyId),
      isNotNull(invoices.issuedAt),
      gte(invoices.issuedAt as any, opts.from),
      lt(invoices.issuedAt as any, opts.to),
    ];
    if (opts.storeId) invoiceWhere.push(eq(invoices.storeId, opts.storeId));

    const invoiceRaw = await this.db
      .select({
        number: invoices.number,
        type: invoices.type,
        issuedAt: invoices.issuedAt,
        dueAt: invoices.dueAt,
        status: invoices.status,
        totalMinor: invoices.totalMinor,
        balanceMinor: invoices.balanceMinor,
        customerSnapshot: invoices.customerSnapshot,
      })
      .from(invoices)
      .where(and(...invoiceWhere))
      .orderBy(invoices.issuedAt)
      .execute();

    const paymentWhere = [
      eq(payments.companyId, companyId),
      eq(payments.status, 'succeeded'),
      isNotNull(payments.invoiceId),
      gte(payments.createdAt, opts.from),
      lt(payments.createdAt, opts.to),
    ];
    if (opts.storeId) paymentWhere.push(eq(payments.storeId, opts.storeId));

    const paymentRaw = await this.db
      .select({
        createdAt: payments.createdAt,
        method: payments.method,
        reference: payments.reference,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
      })
      .from(payments)
      .where(and(...paymentWhere))
      .orderBy(payments.createdAt)
      .execute();

    if (!invoiceRaw.length && !paymentRaw.length) {
      throw new BadRequestException(
        'No invoices or payments found for this period',
      );
    }

    const invoiceCols: Col[] = [
      { field: 'number', title: 'Invoice #' },
      { field: 'issued_at', title: 'Issued' },
      { field: 'due_at', title: 'Due' },
      { field: 'status', title: 'Status' },
      { field: 'customer', title: 'Customer' },
      { field: 'total', title: 'Total' },
      { field: 'balance', title: 'Balance Due' },
    ];

    const invoiceRows = invoiceRaw.map((r) => {
      const snapshot = (r.customerSnapshot ?? null) as {
        name?: string;
      } | null;
      // A credit note (a return or refund) takes its amount off.
      const credit = r.type === 'credit_note';
      return {
        number: r.number ?? '',
        issued_at: fmtDate(r.issuedAt),
        due_at: fmtDate(r.dueAt),
        status: credit ? 'credit note' : (r.status ?? ''),
        customer: snapshot?.name ?? '',
        total: fmtMinor((credit ? -1 : 1) * Number(r.totalMinor ?? 0)),
        balance: fmtMinor(Number(r.balanceMinor ?? 0)),
      };
    });

    const paymentCols: Col[] = [
      { field: 'date', title: 'Date' },
      { field: 'method', title: 'Method' },
      { field: 'reference', title: 'Reference' },
      { field: 'amount', title: 'Amount' },
    ];

    const paymentRows = paymentRaw.map((r) => ({
      date: fmtDate(r.createdAt),
      method: r.method ? humanLabel(r.method) : '',
      reference: r.reference ?? '',
      amount: fmtMinor(Number(r.amountMinor ?? 0)),
    }));

    const filename = this.name('finance-statement');

    if (format === 'pdf') {
      const branding = await this.getBranding(companyId);
      const footer = await buildSalesCentaPoweredByFooter();

      const html = compiledTemplate({
        primaryColor: branding.primaryColor,
        logoUrl: branding.logoUrl,
        companyName: branding.supplierName ?? '',
        dateRange: `${fmtDate(opts.from)} – ${fmtDate(opts.to)}`,
        generatedAt: fmtDate(new Date()),
        invoiceColumns: invoiceCols.map((c) => c.title),
        invoiceRows: invoiceRows.map((r) =>
          invoiceCols.map((c) => (r as any)[c.field] ?? ''),
        ),
        paymentColumns: paymentCols.map((c) => c.title),
        paymentRows: paymentRows.map((r) =>
          paymentCols.map((c) => (r as any)[c.field] ?? ''),
        ),
        footer,
      });

      const browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      let buffer: Buffer;
      try {
        const page = await (await browser.newContext()).newPage();
        await page.setContent(html, { waitUntil: 'networkidle' });
        buffer = (await page.pdf({
          format: 'A4',
          margin: { top: '10mm', bottom: '14mm', left: '10mm', right: '10mm' },
        })) as unknown as Buffer;
      } finally {
        await browser.close();
      }

      return this.aws.uploadPublicPdf({
        key: `company-${companyId}/reports/${filename}.pdf`,
        pdfBuffer: buffer,
      });
    }

    // CSV/Excel: invoices and payments are structurally different rows,
    // so export them as two files' worth of rows concatenated under a
    // leading "section" column rather than forcing one flat schema.
    const combinedCols: Col[] = [
      { field: 'section', title: 'Section' },
      ...invoiceCols,
      { field: 'method', title: 'Method' },
      { field: 'reference', title: 'Reference' },
      { field: 'amount', title: 'Amount' },
    ];

    const combinedRows = [
      ...invoiceRows.map((r) => ({ section: 'Invoice', ...r })),
      ...paymentRows.map((r) => ({
        section: 'Payment',
        number: '',
        issued_at: r.date,
        due_at: '',
        status: '',
        customer: '',
        total: '',
        balance: '',
        method: r.method,
        reference: r.reference,
        amount: r.amount,
      })),
    ];

    const filePath =
      format === 'excel'
        ? await ExportUtil.exportToExcel(combinedRows, combinedCols, filename)
        : ExportUtil.exportToCSV(combinedRows, combinedCols, filename);

    return this.aws.uploadFilePath(filePath, companyId, 'report', 'finance');
  }
}
