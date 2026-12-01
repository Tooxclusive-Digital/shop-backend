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
import {
  escapeHtml,
  QUOTE_PDF_CSS,
  QuotePdfData,
  renderQuoteHtml,
} from './quote-pdf-template';

export { escapeHtml };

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

// Locale follows the currency so the symbol resolves — Intl with no
// locale prints the bare ISO code for many currencies.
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
        name: it.nameSnapshot ?? 'Item',
        dimensions: it.dimensions,
        // Typed per line in the quote editor (quote_request_items.line_note).
        description: it.lineNote ?? null,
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

    const customer = quoteBillTo(
      quote,
      quote.customerId
        ? await loadCustomerBillTo(this.db, companyId, quote.customerId)
        : null,
    );
    const number = (quote as any).quoteNumber ?? quoteId.slice(0, 8);
    const altPayment = quoteOnlyBranding?.altPaymentMethod ?? null;

    const data: QuotePdfData = {
      number,
      date: new Date(quote.createdAt).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
      // Saved as midday UTC on the chosen day, so read it back in UTC.
      validUntil: quote.expiresAt
        ? new Date(quote.expiresAt).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          })
        : null,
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
      taxInclusive: Boolean(quote.taxInclusive),
      supplier: {
        name: normalizedBranding.supplierName || 'Your Company',
        address: normalizedBranding.supplierAddress ?? '',
        email: normalizedBranding.supplierEmail ?? '',
        phone: normalizedBranding.supplierPhone ?? '',
        taxId: normalizedBranding.supplierTaxId ?? '',
      },
      customer: {
        name: customer.name ?? '',
        companyName: customer.companyName ?? '',
        attention: customer.attention ?? '',
        address: customer.address ?? '',
        email: customer.email ?? '',
        phone: customer.phone ?? '',
        taxId: customer.taxId ?? '',
      },
      // A wide banner, when uploaded, takes the logo's place.
      bannerUrl: quoteOnlyBranding?.bannerUrl ?? null,
      logoUrl: normalizedBranding.logoUrl,
      colour: normalizedBranding.primaryColor ?? null,
      lines: lineItems,
      paymentTerms: quote.paymentTerms ?? null,
      bank: normalizedBranding.bankDetails,
      altPayment: altPayment
        ? { label: altPayment.label ?? '', value: altPayment.value ?? '' }
        : null,
      note: quote.customerNote ?? null,
      footerNote:
        quoteOnlyBranding?.footerNote ?? normalizedBranding.footerNote ?? null,
    };

    const html = wrapInHtml(renderQuoteHtml(data), QUOTE_PDF_CSS);
    // Every page names the quote and its page, so a loose page 2 is never
    // a mystery.
    const pdfBuffer = await this.htmlToPdf(html, {
      leftHtml: escapeHtml(`${data.supplier.name} · Quote ${number}`),
      rightHtml:
        'Page <span class="pageNumber"></span> of <span class="totalPages"></span>',
    });

    const safeQuoteNo = String(number).replace(/[^\w-]+/g, '-');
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
      // No logo prints the business name instead, not a broken image.
      logoUrl: branding?.logoUrl?.trim() ? branding.logoUrl : null,
      bankDetails: {
        bankName: account?.bankName ?? '',
        accountName: account?.accountName ?? '',
        accountNumber: account?.accountNumber ?? '',
        // A UK customer can't pay from an account number alone.
        sortCode: account?.sortCode ?? '',
      },
    };
  }

  private async htmlToPdf(
    html: string,
    footer: { leftHtml: string; rightHtml: string },
  ): Promise<Buffer> {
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
      margin: { top: '14mm', bottom: '20mm', left: '14mm', right: '14mm' },
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: await buildSalesCentaPoweredByFooter({
        ...footer,
        sidePadding: '14mm',
      }),
    });

    await browser.close();
    return pdfBuffer;
  }
}
