// src/modules/billing/payments/services/payment-receipt.service.ts
import {
  Injectable,
  BadRequestException,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, or, desc, sql } from 'drizzle-orm';
import { chromium } from 'playwright-chromium';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  paymentReceipts,
  payments,
  invoices,
  orders,
  invoiceBranding,
  companies,
} from 'src/infrastructure/drizzle/schema';
import {
  wrapInHtml,
  renderOfferLetter,
} from 'src/infrastructure/utils/renderOfferLetter';
import {
  paymentReceiptThermalCss,
  paymentReceiptThermalTemplate,
} from '../payment-receipt.template';
import {
  nextReceiptNumberTx,
  resolveReceiptStoreIdTx,
} from './receipt-numbering';
import { customerPaymentMethodLabel } from '../payment-method-label';

@Injectable()
export class PaymentReceiptService {
  private readonly DEFAULT_LOGO_URL =
    'https://your-public-cdn.com/assets/invoice-default-logo.png';

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly aws: AwsService,
  ) {}

  /** Latest successful payment for an order — lets POS re-print a receipt by order. */
  async findLatestPaymentIdForOrder(
    companyId: string,
    orderId: string,
  ): Promise<string> {
    const [row] = await this.db
      .select({ id: payments.id })
      .from(payments)
      .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          eq(payments.status, 'succeeded'),
        ),
      )
      .orderBy(desc(payments.createdAt))
      .limit(1)
      .execute();

    if (!row) throw new NotFoundException('No payment found for this order');
    return row.id;
  }

  private formatMinor(amountMinor: number, currency: string) {
    const value = (amountMinor ?? 0) / 100;
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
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

  private normalizeBranding(branding: any) {
    const logoUrl =
      branding?.logoUrl && branding.logoUrl.trim().length > 0
        ? branding.logoUrl
        : this.DEFAULT_LOGO_URL;

    return { ...branding, logoUrl };
  }

  /* ------------------------------------------------------------ */
  /* Receipt ensure (idempotent, fixes "Receipt not found")        */
  /* ------------------------------------------------------------ */

  private async ensureReceiptForPaymentTx(
    tx: any,
    companyId: string,
    paymentId: string,
  ) {
    const [existing] = await tx
      .select()
      .from(paymentReceipts)
      .where(
        and(
          eq(paymentReceipts.companyId, companyId),
          eq(paymentReceipts.paymentId, paymentId),
        ),
      )
      .execute();

    if (existing) return existing;

    const [p] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();
    if (!p) throw new NotFoundException('Payment not found');

    let inv: any | null = null;
    if ((p as any).invoiceId) {
      const [row] = await tx
        .select({
          id: invoices.id,
          number: invoices.number,
          orderId: invoices.orderId,
          customerSnapshot: invoices.customerSnapshot,
          supplierSnapshot: invoices.supplierSnapshot,
          currency: invoices.currency,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, (p as any).invoiceId),
          ),
        )
        .execute();
      inv = row ?? null;
    }

    const orderId = (p as any).orderId ?? inv?.orderId ?? null;

    let orderNumber: string | null = null;
    if (orderId) {
      const [ord] = await tx
        .select({ orderNumber: orders.orderNumber })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
      orderNumber = ord?.orderNumber ?? null;
    }

    const storeId = await resolveReceiptStoreIdTx(tx, companyId, {
      paymentId,
      invoiceId: (p as any).invoiceId ?? null,
      orderId,
    });
    const { sequenceNumber: seq, receiptNumber } = await nextReceiptNumberTx(
      tx,
      companyId,
      storeId,
    );

    const currency =
      (p as any).currency ??
      inv?.currency ??
      (p as any).meta?.currency ??
      'NGN';

    const [created] = await tx
      .insert(paymentReceipts)
      .values({
        companyId,
        storeId,
        paymentId,

        invoiceId: (p as any).invoiceId ?? null,
        orderId,

        invoiceNumber: inv?.number ?? null,
        orderNumber,

        sequenceNumber: seq,
        receiptNumber,

        currency,
        amountMinor: Number((p as any).amountMinor ?? 0),

        method: (p as any).method,
        reference: (p as any).reference ?? null,

        customerSnapshot: inv?.customerSnapshot ?? null,
        storeSnapshot: inv?.supplierSnapshot ?? null,
        meta: (p as any).meta ?? null,

        issuedAt: new Date(),
        createdByUserId: (p as any).createdByUserId ?? null,
        updatedAt: new Date(),
      } as any)
      .returning()
      .execute();

    return created;
  }

  /* ------------------------------------------------------------ */
  /* Public API (names unchanged)                                 */
  /* ------------------------------------------------------------ */

  async getReceiptViewModel(companyId: string, paymentId: string) {
    // ✅ ensure receipt exists (generate-on-click safe)
    const r = await this.db.transaction((tx) =>
      this.ensureReceiptForPaymentTx(tx, companyId, paymentId),
    );

    // payment row
    const [p] = await this.db
      .select()
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();
    if (!p) throw new NotFoundException('Payment not found');

    // invoice balance remaining (optional)
    let inv: any | null = null;
    if ((r as any).invoiceId) {
      const [row] = await this.db
        .select({
          number: invoices.number,
          balanceMinor: invoices.balanceMinor,
          currency: invoices.currency,
          storeId: invoices.storeId,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, (r as any).invoiceId),
          ),
        )
        .execute();
      inv = row ?? null;
    }

    // orderNumber fallback if receipt didn’t store it
    let ord: any | null = null;
    if ((r as any).orderId) {
      const [row] = await this.db
        .select({ orderNumber: orders.orderNumber })
        .from(orders)
        .where(
          and(
            eq(orders.companyId, companyId),
            eq(orders.id, (r as any).orderId),
          ),
        )
        .execute();
      ord = row ?? null;
    }

    // A sale paid partly with store credit: the other payment's receipt
    // says so, so the customer sees the whole of what they paid.
    let storeCreditMinor = 0;
    const paidOrderId = (p as any).orderId ?? (r as any).orderId ?? null;
    if (paidOrderId && String((p as any).method) !== 'store_credit') {
      const [row] = await this.db
        .select({
          sum: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text`,
        })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            eq(payments.orderId, paidOrderId),
            eq(payments.status, 'succeeded'),
            sql`${payments.method}::text = 'store_credit'`,
          ),
        )
        .execute();
      storeCreditMinor = Number(row?.sum ?? 0);
    }

    // company existence check (kept)
    const [co] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .execute();
    if (!co) throw new BadRequestException('Company not found');

    const storeId = (r as any).storeId ?? inv?.storeId ?? null;
    const branding = this.normalizeBranding(
      await this.getBranding(companyId, storeId),
    );

    const currency =
      (p as any).currency ?? inv?.currency ?? (r as any).currency ?? 'NGN';

    const issuedAt = (
      (r as any).issuedAt ??
      (r as any).createdAt ??
      new Date()
    ).toISOString();

    return {
      receipt: {
        receiptNumber: (r as any).receiptNumber,
        issuedAt,
        orderNumber: (r as any).orderNumber ?? ord?.orderNumber ?? null,
        invoiceNumber: (r as any).invoiceNumber ?? inv?.number ?? null,
      },
      payment: {
        amount: this.formatMinor(Number((p as any).amountMinor ?? 0), currency),
        amountMinor: Number((p as any).amountMinor ?? 0),
        currency,
        method: (p as any).method,
        methodLabel: customerPaymentMethodLabel(String((p as any).method)),
        reference: (p as any).reference ?? null,
        storeCredit:
          storeCreditMinor > 0
            ? this.formatMinor(storeCreditMinor, currency)
            : null,
      },
      invoice: inv
        ? {
            balance: this.formatMinor(Number(inv.balanceMinor ?? 0), currency),
            balanceMinor: Number(inv.balanceMinor ?? 0),
          }
        : null,
      supplier: {
        name: branding?.supplierName ?? 'Your Company',
        address: branding?.supplierAddress ?? '',
        email: branding?.supplierEmail ?? '',
        phone: branding?.supplierPhone ?? '',
      },
      branding: {
        logoUrl: branding?.logoUrl,
        footerNote: branding?.footerNote ?? '',
      },
    };
  }

  async generateReceiptPdfUrl(companyId: string, paymentId: string) {
    // A receipt is an immutable document, so the PDF only needs rendering
    // once — re-rendering launches a headless browser on every print.
    const [cached] = await this.db
      .select({
        pdfUrl: paymentReceipts.pdfUrl,
        storageKey: paymentReceipts.pdfStorageKey,
      })
      .from(paymentReceipts)
      .where(
        and(
          eq(paymentReceipts.companyId, companyId),
          eq(paymentReceipts.paymentId, paymentId),
        ),
      )
      .execute();
    if (cached?.pdfUrl && cached.storageKey) {
      return { pdfUrl: cached.pdfUrl, storageKey: cached.storageKey };
    }

    const data = await this.getReceiptViewModel(companyId, paymentId);

    const template = paymentReceiptThermalTemplate();
    const css = paymentReceiptThermalCss();

    const rawHtml = renderOfferLetter(template, data);
    const html = wrapInHtml(rawHtml, css);

    const pdfBuffer = await this.htmlToPdf(html);

    const key = `company-${companyId}/receipts/payments/${paymentId}/receipt.pdf`;
    const uploaded = await this.aws.uploadPublicPdf({ key, pdfBuffer });

    // Saved here rather than left to callers — the bank-transfer finalize
    // routes generate without attaching, so they never hit the cache.
    await this.attachPdfToReceiptByPaymentId(
      companyId,
      paymentId,
      uploaded.url,
      uploaded.key,
    );

    return { pdfUrl: uploaded.url, storageKey: uploaded.key };
  }

  private async htmlToPdf(html: string): Promise<Buffer> {
    try {
      const browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });

      // Closed even when the PDF fails: a browser left open holds its memory
      // until the server restarts.
      try {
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

        const height = await page.evaluate(() => {
          const el = document.querySelector('.rct') as HTMLElement;
          return el ? el.offsetHeight + 100 : document.body.scrollHeight + 100;
        });

        const pdfBuffer = await page.pdf({
          width: '80mm',
          height: `${height}px`,
          printBackground: true,
        });

        return pdfBuffer;
      } finally {
        await browser.close();
      }
    } catch (e: any) {
      throw new BadRequestException(
        'Failed to generate PDF receipt: ' + (e.message ?? String(e)),
      );
    }
  }

  async attachPdfToReceiptByPaymentId(
    companyId: string,
    paymentId: string,
    pdfUrl: string,
    storageKey: string,
  ) {
    await this.db
      .update(paymentReceipts)
      .set({
        pdfUrl,
        pdfStorageKey: storageKey,
        updatedAt: new Date(),
      } as any)
      .where(
        and(
          eq(paymentReceipts.companyId, companyId),
          eq(paymentReceipts.paymentId, paymentId),
        ),
      )
      .execute();

    return { ok: true };
  }
}
