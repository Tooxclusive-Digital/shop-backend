// src/domains/billing/invoice/invoice-templates/quote-pdf.service.ts
import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { and, asc, desc, eq, isNull, or } from 'drizzle-orm';
import { chromium } from 'playwright-chromium';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  invoiceBranding,
  bankAccounts,
  quoteBranding,
  quoteRequestItems,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import { wrapInHtml } from 'src/infrastructure/utils/renderOfferLetter';
import { buildSalesCentaPoweredByFooter } from 'src/infrastructure/utils/salescenta-footer';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { loadCustomerBillTo } from 'src/domains/billing/invoice/load-customer-bill-to';
import { InvoiceCustomerSnapshot } from 'src/domains/billing/invoice/invoice-customer-snapshot';
import { withDimensions } from './quote-line-dimensions';

// Locale follows the currency so the symbol resolves — Intl with no
// locale prints the bare ISO code for many currencies.
// Shopper-typed text (a storefront quote's name and note) goes into HTML that
// a headless browser renders on our server, so it is escaped first.
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Who a quote is addressed to: a quote linked to a customer prints that
 * customer's Bill To (name, company, Attn, address, tax ID), the same block
 * an invoice prints; one with only typed details prints what was typed.
 */
export function quoteBillTo(
  quote: { customerName: string | null; customerEmail: string | null },
  customer: InvoiceCustomerSnapshot | null,
): InvoiceCustomerSnapshot {
  const typed = {
    name: quote.customerName?.trim() || 'Customer',
    attention: '',
    email: quote.customerEmail ?? '',
    phone: '',
    taxId: '',
    companyName: '',
    address: '',
  };
  if (!customer) return typed;
  return { ...customer, email: customer.email || typed.email };
}

const CURRENCY_LOCALES: Record<string, string> = {
  NGN: 'en-NG',
  GHS: 'en-GH',
  KES: 'en-KE',
  ZAR: 'en-ZA',
  GBP: 'en-GB',
  USD: 'en-US',
  EUR: 'en-IE',
  CAD: 'en-CA',
  AUD: 'en-AU',
  PAB: 'es-PA',
};

/**
 * A quote amount with its currency symbol. Despite the column names, quote
 * amounts (`unitPriceMinor`, `totalMinor` and the rest) store the plain
 * decimal as-is, not minor units, so there is no /100 here.
 */
export function formatQuoteAmount(
  amount: number | null,
  currency: string,
): string {
  const value = amount ?? 0;
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

@Injectable()
export class QuotePdfService {
  private readonly DEFAULT_LOGO_URL =
    'https://your-public-cdn.com/assets/invoice-default-logo.png';

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly awsService: AwsService,
    private readonly auditService: AuditLogService,
  ) {}

  async generateAndUploadPdf(params: {
    companyId: string;
    generatedBy: string;
    quoteId: string;
    storeId?: string | null;
  }) {
    const { companyId, generatedBy, quoteId, storeId } = params;

    const [quote] = await this.db
      .select()
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.id, quoteId),
          eq(quoteRequests.companyId, companyId),
          isNull(quoteRequests.deletedAt),
        ),
      )
      .execute();

    if (!quote) throw new BadRequestException('Quote not found');

    const items = await withDimensions(
      this.db,
      await this.db
        .select()
        .from(quoteRequestItems)
        .where(
          and(
            eq(quoteRequestItems.quoteRequestId, quoteId),
            isNull(quoteRequestItems.deletedAt),
          ),
        )
        .orderBy(asc(quoteRequestItems.position))
        .execute(),
    );

    const resolvedStoreId = storeId ?? quote.storeId ?? null;
    const branding = await this.getBranding(companyId, resolvedStoreId);
    // Bank details come from bank_accounts, not from branding — branding
    // still supplies the logo, colours and footer, but its bankDetails blob
    // was a third copy of the merchant's account that drifted from the ones
    // on invoices and at checkout.
    const bankAccount = await this.getBankAccount(companyId, resolvedStoreId);
    const normalizedBranding = this.normalizeBranding(branding, bankAccount);
    const quoteOnlyBranding = await this.getQuoteBranding(
      companyId,
      resolvedStoreId,
    );

    // The quote's own currency, not a hardcoded 'NGN' — quote_requests
    // has carried a currency column all along (defaulting to GBP), so a
    // non-naira quote rendered its PDF in naira symbols.
    const currency = (quote.currency || 'NGN').toUpperCase();

    const fmt = (amount: number | null) => formatQuoteAmount(amount, currency);

    // Some lines (e.g. "Service charge") are total-only — unitPriceMinor is
    // nullable in the DB precisely to support this, but the template never
    // rendered it that way until now.
    // Despite the "Minor" suffix, every one of these fields (item-level and
    // header-level) is stamped by QuoteService.recalcQuoteTotalsTx off of
    // unitPriceMinor, which stores plain naira — not kobo — so none of them
    // are divided by 100 here, matching the existing convention above.
    const lineItems = items.map((it) => {
      const hasUnitPrice =
        it.unitPriceMinor !== null && it.unitPriceMinor !== undefined;
      const quantity = Number(it.quantity ?? 1);

      return {
        description: it.nameSnapshot ?? 'Item',
        dimensions: it.dimensions,
        quantity,
        unitPrice: hasUnitPrice ? fmt(it.unitPriceMinor as any) : null,
        lineTotal: hasUnitPrice
          ? fmt(
              Number(it.lineNetMinor ?? (it.unitPriceMinor as any) * quantity),
            )
          : null,
      };
    });

    const discountPercent = Number(quote.discountPercent ?? 0);
    const discountLabel =
      discountPercent > 0 ? `Discount (${discountPercent}%)` : 'Discount';

    // Label the totals-panel tax row with the actual tax name/rate (e.g.
    // "VAT (7.50%)") when every priced, taxed line uses the same one —
    // falls back to the generic "Tax" if items use different taxes.
    const distinctTaxLabels = new Set(
      items
        .filter(
          (it) =>
            it.unitPriceMinor !== null &&
            it.unitPriceMinor !== undefined &&
            it.taxName,
        )
        .map(
          (it) =>
            `${it.taxName} (${(Number(it.taxRateBps ?? 0) / 100).toFixed(2)}%)`,
        ),
    );
    const taxLabel =
      distinctTaxLabels.size === 1 ? [...distinctTaxLabels][0] : 'Tax';

    const data = {
      quote: {
        number: (quote as any).quoteNumber ?? quoteId.slice(0, 8),
        createdAt: new Date(quote.createdAt).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
      },
      subTotal: fmt(Number(quote.subtotalMinor ?? 0)),
      discount:
        Number(quote.discountMinor ?? 0) > 0
          ? fmt(Number(quote.discountMinor ?? 0))
          : null,
      discountLabel,
      shipping:
        Number(quote.shippingMinor ?? 0) > 0
          ? fmt(Number(quote.shippingMinor ?? 0))
          : null,
      adjustment:
        Number(quote.adjustmentMinor ?? 0) !== 0
          ? fmt(Number(quote.adjustmentMinor ?? 0))
          : null,
      tax:
        Number(quote.taxMinor ?? 0) > 0
          ? fmt(Number(quote.taxMinor ?? 0))
          : null,
      taxLabel,
      total: fmt(Number(quote.totalMinor ?? 0)),
      supplier: {
        name: normalizedBranding.supplierName ?? 'Your Company',
        address: normalizedBranding.supplierAddress ?? '',
        email: normalizedBranding.supplierEmail ?? '',
        phone: normalizedBranding.supplierPhone ?? '',
        taxId: normalizedBranding.supplierTaxId ?? '',
      },
      customer: quoteBillTo(
        quote,
        quote.customerId
          ? await loadCustomerBillTo(this.db, companyId, quote.customerId)
          : null,
      ),
      branding: {
        // Wide hero banner takes priority over the small corner logo.
        bannerUrl: quoteOnlyBranding?.bannerUrl ?? null,
        logoUrl: normalizedBranding.logoUrl,
        primaryColor: normalizedBranding.primaryColor,
        bankDetails: normalizedBranding.bankDetails,
        altPaymentMethod: quoteOnlyBranding?.altPaymentMethod ?? null,
        footerNote:
          quoteOnlyBranding?.footerNote ?? normalizedBranding.footerNote,
      },
      lines: lineItems,
      note: quote.customerNote ?? null,
      taxInclusive: Boolean(quote.taxInclusive),
    };

    const html = wrapInHtml(this.renderQuoteTemplate(data));
    const pdfBuffer = await this.htmlToPdf(html);

    const safeQuoteNo = (data.quote.number as string).replace(/[^\w-]+/g, '-');
    const key = `company-${companyId}/quotes/${quoteId}/quote__${safeQuoteNo}.pdf`;

    const uploaded = await this.awsService.uploadPublicPdf({ key, pdfBuffer });

    await this.auditService.logAction({
      action: 'generate',
      entity: 'quote_pdf',
      entityId: quoteId,
      userId: generatedBy,
      details: 'Generated quote PDF',
      changes: {
        companyId,
        quoteId,
        storageKey: uploaded.key,
        fileUrl: uploaded.url,
      },
    });

    return {
      pdfUrl: uploaded.url,
      fileName: `${safeQuoteNo}.pdf`,
    };
  }

  private renderQuoteTemplate(data: any): string {
    return `
<div style="padding: 0 10px; font-size: 13px; color: #222;">

${
  data.branding.bannerUrl
    ? `<div style="margin-bottom:28px;"><img src="${data.branding.bannerUrl}" style="display:block; width:100%; max-height:180px; object-fit:cover;" /></div>`
    : ''
}

<div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:36px;">
  <div>
    ${!data.branding.bannerUrl && data.branding.logoUrl ? `<img src="${data.branding.logoUrl}" style="height:48px; margin-bottom:12px;" />` : ''}
    <div style="font-weight:700; font-size:14px; margin-bottom:4px;">${data.supplier.name}</div>
    <div style="color:#666; line-height:1.6;">${data.supplier.address}</div>
    ${data.supplier.email ? `<div style="color:#666;">${data.supplier.email}</div>` : ''}
    ${data.supplier.phone ? `<div style="color:#666;">${data.supplier.phone}</div>` : ''}
    ${data.supplier.taxId ? `<div style="color:#666; margin-top:4px;">Tax ID: ${data.supplier.taxId}</div>` : ''}
  </div>
  <div style="text-align:right;">
    <div style="font-size:26px; font-weight:700; letter-spacing:2px; color:#111; margin-bottom:12px;">QUOTE</div>
    <div style="margin-bottom:4px;"><strong># ${data.quote.number}</strong></div>
  </div>
</div>

<div style="display:flex; justify-content:space-between; gap:24px; margin-bottom:32px;">
  <div style="flex:1;">
    <div style="font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px; margin-bottom:8px;">Bill To</div>
    <div style="font-weight:600; font-size:12px; margin-bottom:4px;">${escapeHtml(data.customer.name)}</div>
    ${data.customer.companyName ? `<div style="color:#444;">${escapeHtml(data.customer.companyName)}</div>` : ''}
    ${data.customer.attention ? `<div style="color:#444;">Attn: ${escapeHtml(data.customer.attention)}</div>` : ''}
    ${data.customer.address ? `<div style="color:#666;">${escapeHtml(data.customer.address)}</div>` : ''}
    ${data.customer.email ? `<div style="color:#666;">${escapeHtml(data.customer.email)}</div>` : ''}
    ${data.customer.taxId ? `<div style="color:#666;">Tax ID: ${escapeHtml(data.customer.taxId)}</div>` : ''}
  </div>

  <div style="flex:1; text-align:right;">
    <div style="margin-bottom:6px;"><span style="color:#666;">Quote Date :</span> ${data.quote.createdAt}</div>
  </div>
</div>

<table style="width:100%; border-collapse:collapse; margin-bottom:0;">
  <thead>
    <tr style="background:#1e293b;">
      <th style="text-align:left; padding:10px 16px; font-size:11px; color:#fff; font-weight:600;">#</th>
      <th style="text-align:left; padding:10px 16px; font-size:11px; color:#fff; font-weight:600;">Item &amp; Description</th>
      <th style="text-align:right; padding:10px 16px; font-size:11px; color:#fff; font-weight:600;">Qty</th>
      <th style="text-align:right; padding:10px 16px; font-size:11px; color:#fff; font-weight:600;">Rate</th>
      <th style="text-align:right; padding:10px 16px; font-size:11px; color:#fff; font-weight:600;">Amount</th>
    </tr>
  </thead>
  <tbody>
    ${data.lines
      .map(
        (l: any, i: number) => `
    <tr style="border-bottom:1px solid #f5f5f5;">
      <td style="padding:12px 16px; color:#333;">${i + 1}</td>
      <td style="padding:12px 16px; color:#333;">
        ${escapeHtml(l.description)}
        ${l.dimensions ? `<div style="margin-top:3px; font-size:11px; color:#777;">${escapeHtml(l.dimensions)}</div>` : ''}
      </td>
      <td style="padding:12px 16px; text-align:right; color:#555;">${l.unitPrice === null ? '' : l.quantity}</td>
      <td style="padding:12px 16px; text-align:right; color:#555;">${l.unitPrice ?? ''}</td>
      <td style="padding:12px 16px; text-align:right; font-weight:600; color:#222;">${l.lineTotal ?? ''}</td>
    </tr>`,
      )
      .join('')}
  </tbody>
</table>

<div style="display:flex; justify-content:flex-end; margin-bottom:32px;">
  <table style="border-collapse:collapse; min-width:280px;">
    <tr>
      <td style="padding:10px 16px; color:#555;">Sub Total</td>
      <td style="padding:10px 16px; text-align:right; color:#222;">${data.subTotal}</td>
    </tr>
    ${
      data.discount
        ? `<tr>
      <td style="padding:10px 16px; color:#555;">${data.discountLabel}</td>
      <td style="padding:10px 16px; text-align:right; color:#222;">-${data.discount}</td>
    </tr>`
        : ''
    }
    ${
      data.shipping
        ? `<tr>
      <td style="padding:10px 16px; color:#555;">Shipping</td>
      <td style="padding:10px 16px; text-align:right; color:#222;">${data.shipping}</td>
    </tr>`
        : ''
    }
    ${
      data.adjustment
        ? `<tr>
      <td style="padding:10px 16px; color:#555;">Adjustment</td>
      <td style="padding:10px 16px; text-align:right; color:#222;">${data.adjustment}</td>
    </tr>`
        : ''
    }
    ${
      data.tax
        ? `<tr>
      <td style="padding:10px 16px; color:#555;">${data.taxLabel}</td>
      <td style="padding:10px 16px; text-align:right; color:#222;">${data.tax}</td>
    </tr>`
        : ''
    }
    <tr style="background:#f1f5f9;">
      <td style="padding:10px 16px; font-weight:700; color:#111;">Total</td>
      <td style="padding:10px 16px; text-align:right; font-weight:700; color:#111;">${data.total}</td>
    </tr>
  </table>
</div>

${
  data.taxInclusive
    ? `<div style="margin-bottom:32px; text-align:right; font-size:10px; color:#999;">Prices inclusive of tax</div>`
    : ''
}

${
  data.note
    ? `<div style="margin-bottom:32px;">
        <div style="font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px; margin-bottom:8px;">Notes</div>
        <div style="color:#555; line-height:1.6;">${escapeHtml(data.note)}</div>
       </div>`
    : ''
}

${
  data.branding.footerNote
    ? `<hr style="border:none; border-top:1px solid #eee; margin-top:32px; margin-bottom:16px;" />
       <div style="font-size:11px; font-weight:700; color:#000; line-height:1.6;">${data.branding.footerNote}</div>`
    : ''
}

</div>
  `.trim();
  }

  private async getBranding(companyId: string, storeId?: string | null) {
    if (!storeId) {
      const [b] = await this.db
        .select()
        .from(invoiceBranding)
        .where(
          and(
            eq(invoiceBranding.companyId, companyId),
            isNull(invoiceBranding.storeId),
          ),
        )
        .execute();
      return b ?? null;
    }

    const rows = await this.db
      .select()
      .from(invoiceBranding)
      .where(
        and(
          eq(invoiceBranding.companyId, companyId),
          or(
            eq(invoiceBranding.storeId, storeId),
            isNull(invoiceBranding.storeId),
          ),
        ),
      )
      .orderBy(desc(invoiceBranding.storeId))
      .execute();

    return rows[0] ?? null;
  }

  private async getQuoteBranding(companyId: string, storeId?: string | null) {
    if (!storeId) {
      const [b] = await this.db
        .select()
        .from(quoteBranding)
        .where(
          and(
            eq(quoteBranding.companyId, companyId),
            isNull(quoteBranding.storeId),
          ),
        )
        .execute();
      return b ?? null;
    }

    const rows = await this.db
      .select()
      .from(quoteBranding)
      .where(
        and(
          eq(quoteBranding.companyId, companyId),
          or(eq(quoteBranding.storeId, storeId), isNull(quoteBranding.storeId)),
        ),
      )
      .orderBy(desc(quoteBranding.storeId))
      .execute();

    return rows[0] ?? null;
  }

  /** The account a customer should pay a quote into. Invoice-usable, since a
   * quote becomes an invoice — store-specific wins over company-wide. */
  private async getBankAccount(companyId: string, storeId?: string | null) {
    const [account] = await this.db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.usableForInvoice, true),
          storeId
            ? or(
                eq(bankAccounts.storeId, storeId),
                isNull(bankAccounts.storeId),
              )
            : isNull(bankAccounts.storeId),
        ),
      )
      .orderBy(asc(bankAccounts.storeId), asc(bankAccounts.sortOrder))
      .limit(1)
      .execute();

    return account ?? null;
  }

  private normalizeBranding(branding: any, account?: any) {
    return {
      ...branding,
      logoUrl: branding?.logoUrl?.trim()
        ? branding.logoUrl
        : this.DEFAULT_LOGO_URL,
      bankDetails: {
        bankName: account?.bankName ?? '',
        accountName: account?.accountName ?? '',
        accountNumber: account?.accountNumber ?? '',
        // A UK customer can't pay from an account number alone.
        sortCode: account?.sortCode ?? '',
      },
    };
  }

  private async htmlToPdf(html: string): Promise<Buffer> {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' });

    await page.evaluate(async () => {
      const imgs = Array.from(document.images);
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve(true)
            : new Promise((res) => {
                img.addEventListener('load', () => res(true));
                img.addEventListener('error', () => res(true));
              }),
        ),
      );
    });

    const pdfBuffer = await page.pdf({
      format: 'A4',
      margin: { top: '14mm', bottom: '20mm', left: '12mm', right: '12mm' },
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: await buildSalesCentaPoweredByFooter(),
    });

    await browser.close();
    return pdfBuffer;
  }
}
