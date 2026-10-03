import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import { chromium } from 'playwright-chromium';
import { addBillingCycle } from '../billing-cycle';
import {
  BillingCycle,
  billingCycleEnum,
} from 'src/infrastructure/drizzle/schema/enum.schema';

function toBillingCycle(value: unknown): BillingCycle {
  return billingCycleEnum.enumValues.includes(value as BillingCycle)
    ? (value as BillingCycle)
    : 'monthly';
}
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companySubscriptions,
  creditTopupRequests,
  subscriptionInvoices,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import {
  SubscriptionInvoicingService,
  type InvoiceLine,
} from './subscription-invoicing.service';

const money = (ngn: number) =>
  `₦${Number(ngn ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

const longDate = (d: Date | string | null | undefined) =>
  d
    ? new Date(d).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '—';

/** "Jun 1 – Jun 30, 2026" style, for the period under a line item. */
const shortDate = (d: Date) =>
  d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/**
 * Nigerian VAT, charged inclusive of the listed price.
 *
 * Inclusive means the amount taken already contains the tax, so an
 * invoice backs it out rather than adding it — a customer reclaiming VAT
 * needs the split stated, and adding 7.5% on top would overstate what
 * they actually paid.
 */
const VAT_RATE = 0.075;

const escape = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (ch) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[ch]!,
  );

/**
 * Invoices for what a merchant pays us — subscriptions and credit
 * top-ups.
 *
 * A tax invoice, not a receipt: VAT is charged inclusive of the listed
 * price, so the invoice states the split rather than the bare amount —
 * that is what a customer reclaims against.
 *
 * Deliberately separate from InvoicePdfService, which renders merchant
 * invoices to their own customers: that carries per-merchant branding,
 * templates and line ordering, none of which applies to a document we
 * issue on our own behalf.
 *
 * Rendered on demand rather than stored. These are a few database rows
 * and a page of HTML, so generating one costs less than tracking a file
 * — and every historical payment gets an invoice without a backfill.
 */
@Injectable()
export class SubscriptionInvoicePdfService {
  constructor(
    @Inject(DRIZZLE) private readonly drizzle: db,
    private readonly config: ConfigService,
    private readonly invoicing: SubscriptionInvoicingService,
  ) {}

  /**
   * Who the invoice is from.
   *
   * Defaulted rather than required: these are stable facts about us, so a
   * missing env var should not produce an unbranded document. The env
   * overrides remain so a staging deployment can identify itself without
   * a code change.
   */
  /**
   * Where to send money, and the TIN a customer's finance team needs.
   *
   * Printed only on unpaid invoices: on a paid one it invites a second
   * payment, which is the expensive kind of mistake to make on a
   * document sent to an accounts department.
   */
  private paymentDetails() {
    return {
      bank: 'Guaranty Trust Bank',
      branch: 'Allen Avenue, Ikeja',
      accountName: 'TOOXCLUSIVE NIGERIA LIMITED',
      accountNumber: '0156675553',
      tin: '17811613-0001',
    };
  }

  private issuer() {
    return {
      name:
        this.config.get<string>('PLATFORM_LEGAL_NAME') ??
        'SalesCenta Enterprises',
      email:
        this.config.get<string>('PLATFORM_BILLING_EMAIL') ??
        'billing@salescenta.com',
      logoUrl:
        this.config.get<string>('PLATFORM_LOGO_URL') ??
        'https://app.salescenta.com/salescenta-icon.png',
    };
  }

  /**
   * The service period one payment covers.
   *
   * Derived from the invoice's own paid date rather than read from
   * company_subscriptions, which stores only the *current* period — every
   * historical invoice would otherwise print today's dates and claim to
   * cover a period it predates.
   */
  private periodFor(paidAt: Date | string, cycle: string | null) {
    const from = new Date(paidAt);
    const to = addBillingCycle(from, toBillingCycle(cycle));
    // Inclusive end: a month bought on the 1st runs to the last day of
    // that month, not into the next one.
    to.setDate(to.getDate() - 1);
    return { from, to };
  }

  /**
   * The single line a payment is billed as.
   *
   * Top-ups are a quantity of credits at a unit rate; subscriptions are
   * one seat of a plan for one period. Falls back to the bare type when
   * the row links to neither.
   */
  private async legacyLine(invoice: {
    type: string;
    amountNGN: number;
    paidAt: Date | null;
    createdAt: Date;
    subscriptionId: string | null;
    topupRequestId: string | null;
  }): Promise<InvoiceLine> {
    const when = invoice.paidAt ?? invoice.createdAt;

    if (invoice.type === 'credit_topup' && invoice.topupRequestId) {
      const [topup] = await this.drizzle
        .select({ credits: creditTopupRequests.credits })
        .from(creditTopupRequests)
        .where(eq(creditTopupRequests.id, invoice.topupRequestId))
        .limit(1);
      const credits = Number(topup?.credits ?? 0);
      return {
        description: 'Message credits',
        period: longDate(when),
        qty: credits,
        unit: credits ? invoice.amountNGN / credits : invoice.amountNGN,
        amount: invoice.amountNGN,
      };
    }

    if (invoice.subscriptionId) {
      const [sub] = await this.drizzle
        .select({
          plan: subscriptionPlans.name,
          cycle: companySubscriptions.billingCycle,
        })
        .from(companySubscriptions)
        .leftJoin(
          subscriptionPlans,
          eq(subscriptionPlans.id, companySubscriptions.planId),
        )
        .where(eq(companySubscriptions.id, invoice.subscriptionId))
        .limit(1);

      if (sub) {
        const p = this.periodFor(when, sub.cycle ?? 'monthly');
        return {
          description: `${sub.plan ?? 'Subscription'} plan`,
          period: `${shortDate(p.from)} – ${shortDate(p.to)}`,
          qty: 1,
          unit: invoice.amountNGN,
          amount: invoice.amountNGN,
        };
      }
    }

    return {
      description:
        invoice.type === 'credit_topup'
          ? 'Credit top-up'
          : 'Subscription payment',
      period: longDate(when),
      qty: 1,
      unit: invoice.amountNGN,
      amount: invoice.amountNGN,
    };
  }

  async render(companyId: string, invoiceId: string): Promise<Buffer> {
    const [invoice] = await this.drizzle
      .select({
        id: subscriptionInvoices.id,
        type: subscriptionInvoices.type,
        status: subscriptionInvoices.status,
        amountNGN: subscriptionInvoices.amountNGN,
        reference: subscriptionInvoices.paystackReference,
        appleTransactionId: subscriptionInvoices.appleTransactionId,
        googleOrderId: subscriptionInvoices.googleOrderId,
        number: subscriptionInvoices.number,
        paidAt: subscriptionInvoices.paidAt,
        periodStart: subscriptionInvoices.periodStart,
        periodEnd: subscriptionInvoices.periodEnd,
        dueAt: subscriptionInvoices.dueAt,
        createdAt: subscriptionInvoices.createdAt,
        subscriptionId: subscriptionInvoices.subscriptionId,
        topupRequestId: subscriptionInvoices.topupRequestId,
        companyName: companies.name,
        legalName: companies.legalName,
        billingEmail: companies.billingEmail,
      })
      .from(subscriptionInvoices)
      .leftJoin(companies, eq(companies.id, subscriptionInvoices.companyId))
      // Scoped to the company: an invoice is only ever the payer's to read,
      // and an id alone must not be enough to fetch someone else's.
      .where(
        and(
          eq(subscriptionInvoices.id, invoiceId),
          eq(subscriptionInvoices.companyId, companyId),
        ),
      )
      .limit(1);

    if (!invoice) throw new NotFoundException('Invoice not found');

    // Apple and Google sell these subscriptions and issue the receipt; our row stores no real amount.
    if (invoice.appleTransactionId || invoice.googleOrderId) {
      const seller = invoice.appleTransactionId ? 'Apple' : 'Google';
      throw new BadRequestException(
        `This payment was made through ${seller}, which issues the receipt for it.`,
      );
    }

    const paid = invoice.status === 'paid';

    // Stored period wins: an invoice issued ahead of payment has no
    // paidAt to derive from, and a re-issued one must bill the period it
    // originally covered rather than today's.
    let lines =
      invoice.periodStart && invoice.periodEnd
        ? await this.invoicing.linesFor(
            companyId,
            invoice.periodStart,
            invoice.periodEnd,
          )
        : [await this.legacyLine(invoice)];

    // The stored amount is what was invoiced; the lines are recomputed
    // from current configuration. They diverge if an add-on's term was
    // edited after the invoice was issued, and a document whose lines do
    // not sum to its own total is worse than a vague one — so fall back
    // to a single line for the amount actually billed.
    const lineTotal = lines.reduce((sum, l) => sum + l.amount, 0);
    if (lineTotal !== invoice.amountNGN) {
      const fallback = await this.legacyLine(invoice);
      lines = [
        {
          ...fallback,
          amount: invoice.amountNGN,
          unit: invoice.amountNGN,
          // Keep the invoice's own period, not one derived from the paid
          // date — the stored period is what was actually billed.
          period:
            invoice.periodStart && invoice.periodEnd
              ? `${shortDate(invoice.periodStart)} – ${shortDate(invoice.periodEnd)}`
              : fallback.period,
        },
      ];
    }

    const html = this.html({
      // Falls back to the id for rows issued before numbering existed,
      // so historical invoices still render rather than showing blank.
      number: invoice.number ?? `SC-${invoice.id.slice(0, 8).toUpperCase()}`,
      billedTo: invoice.legalName || invoice.companyName || 'Customer',
      billedToEmail: invoice.billingEmail ?? '',
      issued: longDate(invoice.createdAt),
      due: longDate(invoice.dueAt ?? invoice.paidAt ?? invoice.createdAt),
      paid,
      reference: invoice.reference ?? '',
      lines,
      amount: invoice.amountNGN,
    });

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle' });
      return await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
      });
    } finally {
      await browser.close();
    }
  }

  private html(v: {
    number: string;
    billedTo: string;
    billedToEmail: string;
    issued: string;
    due: string;
    paid: boolean;
    reference: string;
    lines: InvoiceLine[];
    amount: number;
  }): string {
    const issuer = this.issuer();
    const pay = this.paymentDetails();

    // VAT is inclusive: the amount charged already contains it, so the
    // net is backed out rather than the tax added on top. Showing the
    // split is what makes this a tax invoice a customer can reclaim
    // against, instead of a bare receipt.
    // Rounded to kobo, and the VAT taken as the remainder so the two
    // always sum back to the total. Rounding both independently leaves a
    // line that does not add up, which is the first thing an accountant
    // checks.
    const net = Math.round((v.amount / (1 + VAT_RATE)) * 100) / 100;
    const vat = Math.round((v.amount - net) * 100) / 100;

    // Sub-naira unit prices (credits at ₦2.20 each, say) need more than
    // two decimals or they render as ₦0.00.
    const unitPrice = (n: number) => (n < 1 ? `₦${n.toFixed(6)}` : money(n));

    const rows = v.lines
      .map(
        (l) => `<tr>
      <td>${escape(l.description)}<br/>
        <span class="muted">${escape(l.period)}</span></td>
      <td>${l.qty.toLocaleString()}</td>
      <td>${escape(unitPrice(l.unit))}</td>
      <td>${escape(money(l.amount))}</td>
    </tr>`,
      )
      .join('');

    return `<!doctype html>
<html><head><meta charset="utf-8"><title>Invoice ${escape(v.number)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", Roboto, Helvetica,
    Arial, sans-serif; color: #1a1a1a; font-size: 12px; line-height: 1.5; }
  h1 { font-size: 30px; margin: 0 0 22px; letter-spacing: -0.02em; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; }
  .logo { height: 46px; width: auto; }
  .facts td { padding: 1px 0; vertical-align: top; }
  .facts td:first-child { font-weight: 600; padding-right: 18px; white-space: nowrap; }
  .parties { display: flex; gap: 72px; margin-top: 30px; }
  .parties h3 { font-size: 12px; margin: 0 0 6px; }
  .muted { color: #6b7280; }
  .due { font-size: 20px; font-weight: 700; margin: 34px 0 0; letter-spacing: -0.01em; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 30px; }
  table.items th { font-size: 11px; font-weight: 400; color: #6b7280;
    text-align: right; padding-bottom: 8px; border-bottom: 1px solid #e5e7eb; }
  table.items th:first-child { text-align: left; }
  table.items td { padding: 14px 0; text-align: right;
    border-bottom: 1px solid #f0f0f0; }
  table.items td:first-child { text-align: left; }
  .totals { width: 58%; margin-left: 42%; border-collapse: collapse; margin-top: 4px; }
  .totals td { padding: 7px 0; border-bottom: 1px solid #f0f0f0; }
  .totals td:last-child { text-align: right; }
  .totals tr:last-child td { border-bottom: none; font-weight: 700; font-size: 13px; }
  .foot { margin-top: 34px; font-size: 10px; }
  .pay { margin-top: 40px; padding: 16px 18px; border: 1px solid #e5e7eb;
    border-radius: 6px; background: #fafafa; }
  .pay h3 { margin: 0 0 10px; font-size: 11px; text-transform: uppercase;
    letter-spacing: .06em; color: #6b7280; }
  .paytable { width: auto; border-collapse: collapse; }
  .paytable td { padding: 3px 0; border: none; text-align: left; }
  .paytable td:first-child { color: #6b7280; padding-right: 26px;
    white-space: nowrap; }
</style></head>
<body>
  <div class="top">
    <div>
      <h1>Invoice</h1>
      <table class="facts">
        <tr><td>Invoice number</td><td>${escape(v.number)}</td></tr>
        <tr><td>Date of issue</td><td>${escape(v.issued)}</td></tr>
        <tr><td>Date due</td><td>${escape(v.due)}</td></tr>
      </table>
    </div>
    ${
      issuer.logoUrl
        ? `<img class="logo" src="${escape(issuer.logoUrl)}" alt="" />`
        : ''
    }
  </div>

  <div class="parties">
    <div>
      <h3>${escape(issuer.name)}</h3>
      <div class="muted">${escape(issuer.email)}</div>
    </div>
    <div>
      <h3>Bill to</h3>
      <div>${escape(v.billedTo)}</div>
      ${v.billedToEmail ? `<div class="muted">${escape(v.billedToEmail)}</div>` : ''}
    </div>
  </div>

  <div class="due">
    ${escape(money(v.amount))} NGN ${v.paid ? 'paid' : 'due'} ${escape(v.due)}
  </div>

  <table class="items">
    <thead><tr>
      <th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <table class="totals">
    <tr><td>Subtotal (excl. VAT)</td><td>${escape(money(net))}</td></tr>
    <tr>
      <td>VAT ${(VAT_RATE * 100).toFixed(1)}% (included)</td>
      <td>${escape(money(vat))}</td>
    </tr>
    <tr><td>Total</td><td>${escape(money(v.amount))}</td></tr>
    <tr>
      <td>${v.paid ? 'Amount paid' : 'Amount due'}</td>
      <td>${escape(money(v.amount))} NGN</td>
    </tr>
  </table>

  ${
    v.paid
      ? ''
      : `<div class="pay">
    <h3>Payment details</h3>
    <table class="paytable">
      <tr><td>Bank</td><td>${escape(pay.bank)}</td></tr>
      <tr><td>Branch</td><td>${escape(pay.branch)}</td></tr>
      <tr><td>Account name</td><td>${escape(pay.accountName)}</td></tr>
      <tr><td>Account number</td><td><strong>${escape(pay.accountNumber)}</strong></td></tr>
      <tr><td>TIN</td><td>${escape(pay.tin)}</td></tr>
    </table>
  </div>`
  }

  <div class="foot muted">
    ${v.reference ? `Reference ${escape(v.reference)}<br/>` : ''}
    Thanks for your business.
  </div>
</body></html>`;
  }
}
