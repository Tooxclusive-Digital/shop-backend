// src/modules/billing/payments/services/payment-receipt.service.ts
import {
  Injectable,
  BadRequestException,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or, desc, sql } from 'drizzle-orm';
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
  orderItems,
  orderCustomItems,
  inventoryLocations,
  users,
  customers,
  invoiceLineTaxes,
} from 'src/infrastructure/drizzle/schema';
import {
  wrapInHtml,
  renderOfferLetter,
} from 'src/infrastructure/utils/renderOfferLetter';
import {
  nextReceiptNumberTx,
  resolveReceiptStoreIdTx,
} from './receipt-numbering';
import { customerPaymentMethodLabel } from '../payment-method-label';
import { footerNoteForRender } from '../../invoice/invoice-templates/footer-note';
import { saleReceiptCss, saleReceiptTemplate } from '../sale-receipt.template';
import {
  receiptAmount,
  receiptDate,
  receiptDay,
  receiptMoney,
  servedByName,
  lineAmountMinor,
  splitItemName,
  taxLabel,
} from '../sale-receipt.format';

/**
 * The PDF's file name carries the template's version: a receipt saved
 * under an older one is drawn again in the current layout the next time
 * it's opened, then kept.
 */
// Named per layout: a PDF saved under an older name is drawn again once.
// v2 printed 0.00 for most item prices, so those are redrawn as v3.
const SALE_RECEIPT_FILE = 'receipt-v3.pdf';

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

  /**
   * The sale receipt's data (sale-receipt.template.ts): the whole order as
   * of this payment. Items and totals, then every payment taken up to and
   * including this one, and what's still owed. `gift` leaves the prices
   * off (the template hides them).
   */
  async getSaleReceiptViewModel(
    companyId: string,
    paymentId: string,
    opts: { gift?: boolean } = {},
  ) {
    const r = await this.db.transaction((tx) =>
      this.ensureReceiptForPaymentTx(tx, companyId, paymentId),
    );

    const [p] = await this.db
      .select()
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();
    if (!p) throw new NotFoundException('Payment not found');

    const [co] = await this.db
      .select({
        name: companies.name,
        timezone: companies.timezone,
        vatNumber: companies.vatNumber,
      })
      .from(companies)
      .where(eq(companies.id, companyId))
      .execute();
    if (!co) throw new BadRequestException('Company not found');
    // Most companies still carry the UTC default; the businesses are in
    // Nigeria, so that reads as Lagos time.
    const timeZone =
      co.timezone && co.timezone !== 'UTC' ? co.timezone : 'Africa/Lagos';

    const orderId: string | null =
      (p as any).orderId ?? (r as any).orderId ?? null;
    const [ord] = orderId
      ? await this.db
          .select()
          .from(orders)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute()
      : [];

    // The order's invoices, for its payments and its tax lines.
    const orderInvoices = orderId
      ? await this.db
          .select({
            id: invoices.id,
            number: invoices.number,
            storeId: invoices.storeId,
            customerSnapshot: invoices.customerSnapshot,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, companyId),
              eq(invoices.orderId, orderId),
              eq(invoices.type, 'invoice'),
            ),
          )
          .orderBy(desc(invoices.createdAt))
          .execute()
      : [];
    const invoiceIds = orderInvoices.map((i) => i.id);
    if ((p as any).invoiceId && !invoiceIds.includes((p as any).invoiceId)) {
      invoiceIds.push((p as any).invoiceId);
    }

    const currency: string =
      (ord as any)?.currency ??
      (p as any).currency ??
      (r as any).currency ??
      'NGN';

    // ── Items ────────────────────────────────────────────────────────
    const lines = ord
      ? await this.db
          .select({
            name: orderItems.name,
            quantity: orderItems.quantity,
            unitPrice: orderItems.unitPrice,
            lineTotal: orderItems.lineTotal,
            unitPriceMinor: orderItems.unitPriceMinor,
            lineTotalMinor: orderItems.lineTotalMinor,
          })
          .from(orderItems)
          .where(
            and(
              eq(orderItems.companyId, companyId),
              eq(orderItems.orderId, ord.id),
            ),
          )
          .orderBy(asc(orderItems.createdAt))
          .execute()
      : [];
    const customLines = ord
      ? await this.db
          .select({
            name: orderCustomItems.name,
            quantity: orderCustomItems.quantity,
            unitPrice: orderCustomItems.unitPrice,
            lineTotal: orderCustomItems.lineTotal,
            unitPriceMinor: orderCustomItems.unitPriceMinor,
            lineTotalMinor: orderCustomItems.lineTotalMinor,
          })
          .from(orderCustomItems)
          .where(
            and(
              eq(orderCustomItems.companyId, companyId),
              eq(orderCustomItems.orderId, ord.id),
            ),
          )
          .orderBy(asc(orderCustomItems.createdAt))
          .execute()
      : [];
    const items = [...lines, ...customLines].map((l) => {
      const { title, variant } = splitItemName(String(l.name ?? ''));
      return {
        title,
        variant,
        quantity: Number(l.quantity ?? 0),
        unitPrice: receiptAmount(
          lineAmountMinor(l.unitPrice, l.unitPriceMinor),
        ),
        lineTotal: receiptAmount(
          lineAmountMinor(l.lineTotal, l.lineTotalMinor),
        ),
      };
    });

    // ── Tax lines: added to the total, or already inside the prices ─────
    const taxRows = invoiceIds.length
      ? await this.db
          .select({
            name: invoiceLineTaxes.name,
            rateBps: invoiceLineTaxes.rateBps,
            inclusive: invoiceLineTaxes.inclusive,
            amountMinor: sql<string>`sum(${invoiceLineTaxes.amountMinor})::text`,
          })
          .from(invoiceLineTaxes)
          .where(
            and(
              eq(invoiceLineTaxes.companyId, companyId),
              // The order's current invoice only, not a voided earlier one.
              eq(
                invoiceLineTaxes.invoiceId,
                orderInvoices[0]?.id ?? invoiceIds[0],
              ),
            ),
          )
          .groupBy(
            invoiceLineTaxes.name,
            invoiceLineTaxes.rateBps,
            invoiceLineTaxes.inclusive,
          )
          .execute()
      : [];
    const taxesAdded: { label: string; amount: string }[] = [];
    const taxesIncluded: { label: string; amount: string }[] = [];
    for (const t of taxRows) {
      const amountMinor = Number(t.amountMinor ?? 0);
      if (amountMinor <= 0) continue;
      const row = {
        label: taxLabel(t.name, t.rateBps, !!t.inclusive),
        amount: receiptAmount(amountMinor),
      };
      (t.inclusive ? taxesIncluded : taxesAdded).push(row);
    }
    const taxTotalMinor = Number((ord as any)?.taxTotalMinor ?? 0);
    if (!taxRows.length && taxTotalMinor > 0) {
      taxesAdded.push({ label: 'Tax', amount: receiptAmount(taxTotalMinor) });
    }

    // ── Payments up to and including this one ───────────────────────
    const thisAt = new Date((p as any).createdAt ?? Date.now());
    const paymentRows = await this.db
      .select({
        id: payments.id,
        method: payments.method,
        amountMinor: payments.amountMinor,
        reference: payments.reference,
        meta: payments.meta,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.status, 'succeeded'),
          orderId && invoiceIds.length
            ? or(
                eq(payments.orderId, orderId),
                inArray(payments.invoiceId, invoiceIds),
              )
            : orderId
              ? eq(payments.orderId, orderId)
              : eq(payments.id, paymentId),
        ),
      )
      .orderBy(asc(payments.createdAt))
      .execute();
    const upToThis = paymentRows.filter(
      (row) =>
        row.id === paymentId ||
        new Date(row.createdAt as any).getTime() <= thisAt.getTime(),
    );
    const receiptDayText = receiptDay(thisAt, timeZone);
    const paymentLines = upToThis.map((row) => {
      const meta = (row.meta ?? {}) as Record<string, any>;
      const day = receiptDay(new Date(row.createdAt as any), timeZone);
      const tendered = Number(meta.cashTenderedMinor ?? 0);
      return {
        // Earlier payments on other days say when they were taken.
        day: day !== receiptDayText ? day : null,
        label: customerPaymentMethodLabel(String(row.method)),
        amount: receiptAmount(Number(row.amountMinor ?? 0)),
        reference:
          row.reference && String(row.method) !== 'cash'
            ? String(row.reference)
            : null,
        cashTendered: tendered > 0 ? receiptAmount(tendered) : null,
        change:
          tendered > 0 ? receiptAmount(Number(meta.changeMinor ?? 0)) : null,
      };
    });
    const paidSoFarMinor = upToThis.reduce(
      (sum, row) => sum + Number(row.amountMinor ?? 0),
      0,
    );
    const totalMinor = Number(
      (ord as any)?.totalMinor ?? (p as any).amountMinor ?? 0,
    );
    const balanceMinor = Math.max(totalMinor - paidSoFarMinor, 0);

    // ── Who, where ───────────────────────────────────────────────────
    const [staff] = (p as any).createdByUserId
      ? await this.db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, (p as any).createdByUserId))
          .execute()
      : [];
    const [cust] = (ord as any)?.customerId
      ? await this.db
          .select({ displayName: customers.displayName })
          .from(customers)
          .where(
            and(
              eq(customers.companyId, companyId),
              eq(customers.id, (ord as any).customerId),
            ),
          )
          .execute()
      : [];
    const snapshotName = (orderInvoices[0]?.customerSnapshot as any)?.name;
    const customerName =
      String(cust?.displayName ?? snapshotName ?? '').trim() || null;

    const locationId = (ord as any)?.originInventoryLocationId ?? null;
    const [loc] = locationId
      ? await this.db
          .select({
            name: inventoryLocations.name,
            addressLine1: inventoryLocations.addressLine1,
            addressLine2: inventoryLocations.addressLine2,
            city: inventoryLocations.city,
            region: inventoryLocations.region,
          })
          .from(inventoryLocations)
          .where(
            and(
              eq(inventoryLocations.companyId, companyId),
              eq(inventoryLocations.id, locationId),
            ),
          )
          .execute()
      : [];
    const isOnline =
      (ord as any)?.channel === 'online' || !!(ord as any)?.cartId;

    const storeId =
      (r as any).storeId ??
      (ord as any)?.storeId ??
      orderInvoices[0]?.storeId ??
      null;
    const branding = await this.getBranding(companyId, storeId);

    // A shop with its own address prints it; else the business address.
    const locAddress = loc
      ? [
          [loc.addressLine1, loc.addressLine2].filter(Boolean).join(', '),
          [loc.city, loc.region].filter(Boolean).join(', '),
        ].filter((x) => x && x.trim().length > 0)
      : [];
    const addressLines = locAddress.length
      ? locAddress
      : String(branding?.supplierAddress ?? '')
          .split(/\n+/)
          .map((x) => x.trim())
          .filter(Boolean);
    const contact = [branding?.supplierPhone, branding?.supplierEmail]
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .join(' · ');

    const discountMinor = Number((ord as any)?.discountTotalMinor ?? 0);
    const shippingMinor = Number((ord as any)?.shippingTotalMinor ?? 0);
    const subtotalMinor = Number(
      (ord as any)?.subtotalMinor ?? totalMinor + discountMinor,
    );
    const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

    const gift = !!opts.gift;
    const issuedAt = new Date(
      (r as any).issuedAt ?? (r as any).createdAt ?? thisAt,
    );

    return {
      gift,
      receipt: {
        title: gift
          ? 'GIFT RECEIPT'
          : balanceMinor > 0
            ? 'RECEIPT · PART PAYMENT'
            : 'SALES RECEIPT',
        receiptNumber: (r as any).receiptNumber,
        orderNumber:
          (r as any).orderNumber ?? (ord as any)?.orderNumber ?? null,
        invoiceNumber:
          (r as any).invoiceNumber ?? orderInvoices[0]?.number ?? null,
        date: receiptDate(issuedAt, timeZone),
        placeLabel: isOnline ? 'Sold' : 'Shop',
        place: isOnline ? 'Online' : (loc?.name ?? null),
        servedBy: isOnline
          ? null
          : servedByName(staff?.firstName, staff?.lastName),
        customer: customerName,
      },
      items,
      totals: {
        itemCount,
        subtotal: receiptAmount(subtotalMinor),
        discount: discountMinor > 0 ? receiptAmount(discountMinor) : null,
        shipping: shippingMinor > 0 ? receiptAmount(shippingMinor) : null,
        taxesAdded,
        taxesIncluded,
        total: receiptMoney(totalMinor, currency),
      },
      payments: paymentLines,
      paidSoFar: receiptMoney(paidSoFarMinor, currency),
      balance: balanceMinor > 0 ? receiptMoney(balanceMinor, currency) : null,
      supplier: {
        name: String(branding?.supplierName ?? '').trim() || co.name,
        addressLines,
        contact: contact || null,
        taxId:
          String(branding?.supplierTaxId ?? co.vatNumber ?? '').trim() || null,
      },
      branding: {
        // Only a logo the business set: no placeholder image.
        logoUrl:
          branding?.logoUrl && String(branding.logoUrl).trim().length > 0
            ? branding.logoUrl
            : null,
      },
      // The settings editor saves the note as HTML: cleaned to a few
      // formatting tags, and '' when it has no words.
      footerNote: footerNoteForRender(branding?.footerNote) || null,
    };
  }

  async generateReceiptPdfUrl(companyId: string, paymentId: string) {
    // A receipt is an immutable document, so the PDF only needs rendering
    // once — re-rendering launches a headless browser on every print. One
    // saved in an older layout (another file name) is drawn again.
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
    if (
      cached?.pdfUrl &&
      cached.storageKey &&
      cached.storageKey.endsWith(`/${SALE_RECEIPT_FILE}`)
    ) {
      return { pdfUrl: cached.pdfUrl, storageKey: cached.storageKey };
    }

    const pdfBuffer = await this.renderSaleReceipt(companyId, paymentId);

    const key = `company-${companyId}/receipts/payments/${paymentId}/${SALE_RECEIPT_FILE}`;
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

  /**
   * The same receipt without prices, to go in with a present. Not kept:
   * each one is drawn when asked for, under its own file name (the CDN
   * keeps a file it has served, so a name is never reused).
   */
  async generateGiftReceiptPdfUrl(companyId: string, paymentId: string) {
    const pdfBuffer = await this.renderSaleReceipt(companyId, paymentId, {
      gift: true,
    });
    const key = `company-${companyId}/receipts/payments/${paymentId}/gift-${Date.now()}.pdf`;
    const uploaded = await this.aws.uploadPublicPdf({ key, pdfBuffer });
    return { pdfUrl: uploaded.url, storageKey: uploaded.key };
  }

  private async renderSaleReceipt(
    companyId: string,
    paymentId: string,
    opts: { gift?: boolean } = {},
  ) {
    const data = await this.getSaleReceiptViewModel(companyId, paymentId, opts);
    const html = wrapInHtml(
      renderOfferLetter(saleReceiptTemplate(), data),
      saleReceiptCss(),
    );
    return this.htmlToPdf(html);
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
