// src/modules/billing/payments/services/payment.service.ts
import {
  BadRequestException,
  Injectable,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, sql, desc, type SQL } from 'drizzle-orm';
import { STATUSES_KEPT_ON_FULL_PAYMENT } from 'src/domains/commerce/orders/order-status-rules';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  invoices,
  payments,
  paymentAllocations,
  paymentFiles,
  paymentProviderEvents,
  orders,
  orderEvents,
  paymentReceipts,
  checkouts,
  customers,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { InvoiceService } from '../../invoice/invoice.service';
import { defaultId } from 'src/infrastructure/drizzle/id';
import {
  FinalizeBankTransferPaymentInput,
  ListPaymentsQueryInput,
  PaystackSuccessInput,
} from '../inputs';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { OrderPaymentConfirmedNotificationService } from 'src/domains/notification/email/services/order-payment-confirmed.service';
import { PaymentReceiptService } from './payment-receipt.service';
import { paymentMethodInSentence } from '../payment-method-label';
import {
  applyOrderPaymentsToInvoiceTx,
  applyOrderPaymentsToOpenInvoiceTx,
  describeAppliedOrderPayments,
} from '../order-payments-to-invoice';
import { humanLabel } from 'src/domains/reports/report-labels';
import {
  nextReceiptNumberTx,
  resolveReceiptStoreIdTx,
} from './receipt-numbering';
import { BankTransferEvidenceUploadedNotificationService } from 'src/domains/notification/email/services/bank-transfer-evidence-uploaded.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { RecordInvoicePaymentInput } from '../inputs/record-invoice-payment.type';
import { FinalizePendingOrderBankTransferPaymentInput } from '../inputs/finalize-bank-transfer.type';
import { RecordOrderPaymentInput } from '../inputs/record-order-payment.type';
import { resolveReceivedInto } from '../payment-received-into';
import {
  isInvoicingEnabled,
  INVOICING_ENABLED_SETTING_KEY,
} from '../../invoice/invoicing-enabled';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import {
  appointments,
  companySubscriptions,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { DomainEvents } from 'src/infrastructure/events/domain-events';

function sanitizeFileName(name: string) {
  return (name || 'upload')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 120);
}

function assertEvidenceMime(mimeType: string) {
  const mt = (mimeType || '').toLowerCase();
  const isPdf = mt === 'application/pdf';
  const isImage = mt.startsWith('image/');
  if (!isPdf && !isImage) {
    throw new BadRequestException('Evidence must be a PDF or image');
  }
}

// The order statuses a fully paid invoice leaves alone (see
// STATUSES_KEPT_ON_FULL_PAYMENT), as a parameter list for the UPDATEs below.
const KEPT_ON_FULL_PAYMENT_SQL = sql.join(
  STATUSES_KEPT_ON_FULL_PAYMENT.map((s) => sql`${s}`),
  sql`, `,
);

@Injectable()
export class PaymentService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly aws: AwsService,
    private readonly invoiceService: InvoiceService,
    private readonly notifications: NotificationsService,
    private readonly loyalty: LoyaltyService,
    private readonly paymentConfirmedEmail: OrderPaymentConfirmedNotificationService,
    private readonly paymentReceipt: PaymentReceiptService,
    private readonly evidenceUploadedEmail: BankTransferEvidenceUploadedNotificationService,
    private readonly auditService: AuditLogService,
    private readonly companySettings: CompanySettingsService,
    private readonly stock: InventoryStockService,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly events: DomainEvents,
    private readonly storeCredit: StoreCreditService,
  ) {}

  /**
   * How a payment meets store credit (docs/store-credit/plan.md), checked
   * before anything is written:
   * - paid with store credit: needs a customer, and can't be more than is
   *   owed (their balance is checked when it's spent);
   * - more than is owed: refused, unless the person chose to keep the
   *   extra as the customer's store credit (creditExtra).
   * Returns the part that settles what's owed and the part kept as credit.
   */
  private planStoreCredit(p: {
    method: string;
    requestedMinor: number;
    remainingMinor: number;
    customerId: string | null;
    creditExtra?: boolean;
    exceedsMessage: string;
  }) {
    if (p.method === 'store_credit' && !p.customerId) {
      throw new BadRequestException(
        'Add a customer to this order to pay with their store credit.',
      );
    }
    if (p.requestedMinor <= p.remainingMinor) {
      return { appliedMinor: p.requestedMinor, extraMinor: 0 };
    }
    if (!p.creditExtra || p.method === 'store_credit') {
      throw new BadRequestException(p.exceedsMessage);
    }
    if (!p.customerId) {
      throw new BadRequestException(
        'Add a customer to this order to keep the extra as their store credit.',
      );
    }
    return {
      appliedMinor: p.remainingMinor,
      extraMinor: p.requestedMinor - p.remainingMinor,
    };
  }

  /**
   * A booking's order: one an appointment points at. Its deposit is a real
   * part payment, unlike any other order's (see the transfer and gateway
   * paths below). Read from the appointment, not orders.source_type:
   * booking orders are made as manual orders, which keeps Add item on
   * them in the admin and the app.
   */
  private async isBookingOrderInTx(
    tx: any,
    companyId: string,
    orderId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.companyId, companyId),
          eq(appointments.orderId, orderId),
        ),
      )
      .limit(1)
      .execute();
    return !!row;
  }

  /**
   * A part payment takes an order out of Draft: money is in, so it's
   * waiting on the rest (Pending) rather than unfinished. Only a draft
   * moves; true when it did.
   */
  private async partPaidOutOfDraftInTx(
    tx: any,
    companyId: string,
    orderId: string,
  ): Promise<boolean> {
    const moved = await tx
      .update(orders)
      .set({ status: 'pending_payment', updatedAt: new Date() })
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.id, orderId),
          eq(orders.status, 'draft'),
        ),
      )
      .returning({ id: orders.id })
      .execute();
    return moved.length > 0;
  }

  /** After the payment row exists: spends the credit it was paid with, or
   * keeps what was paid beyond the balance as credit. */
  private async applyStoreCreditInTx(
    tx: any,
    p: {
      companyId: string;
      customerId: string | null;
      method: string;
      paymentId: string;
      orderId: string | null;
      currency: string;
      appliedMinor: number;
      extraMinor: number;
      userId: string;
    },
  ) {
    if (!p.customerId) return null;
    if (p.method === 'store_credit') {
      await this.storeCredit.spendInTx(tx, {
        companyId: p.companyId,
        customerId: p.customerId,
        amountMinor: p.appliedMinor,
        currency: p.currency,
        orderId: p.orderId,
        paymentId: p.paymentId,
        createdByUserId: p.userId,
      });
    }
    if (p.extraMinor > 0) {
      const issued = await this.storeCredit.issueInTx(tx, {
        companyId: p.companyId,
        customerId: p.customerId,
        amountMinor: p.extraMinor,
        kind: 'overpaid',
        currency: p.currency,
        orderId: p.orderId,
        paymentId: p.paymentId,
        note: 'Paid more than was owed',
        createdByUserId: p.userId,
      });
      return issued.entry.id;
    }
    return null;
  }

  /**
   * Run inside every path that records money against an order, before the
   * order is marked paid. If the reservation sweep auto-cancelled the
   * order because its stock hold ran out (a card payment that finished
   * late, a transfer confirmed after the window), the order is brought
   * back so the payment lands on a live order. Orders cancelled by a
   * person are left alone.
   *
   * Returns what to run once the transaction has committed: a merchant
   * alert when some of the stock sold out in the meantime. Sent after
   * commit so a payment that fails part-way can't raise a false alarm.
   */
  private async reinstateIfHoldExpiredInTx(
    tx: any,
    companyId: string,
    orderId: string | null | undefined,
  ): Promise<() => void> {
    const noop = () => undefined;
    if (!orderId) return noop;

    const res = await this.stock.reinstateExpiredOrderInTx(
      tx,
      companyId,
      orderId,
    );
    if (!res.reinstated || res.shortfalls.length === 0) return noop;

    return () => {
      this.notifications
        .create({
          companyId,
          storeId: res.storeId,
          type: 'stock_oversold',
          title: 'Paid order is short of stock',
          body: `Order #${res.orderNumber ?? orderId} was paid after its stock hold expired, and ${res.shortfalls.length} item(s) have sold out since. Restock or refund.`,
          data: { orderId, shortfalls: res.shortfalls },
          channel: 'both',
        })
        .catch(() => undefined);
    };
  }

  // ── Email helpers ─────────────────────────────────────────────────────────

  /**
   * Orders created online never have customerId set (see checkout.service.ts),
   * so the reliable recipient is the checkout's own email; customers.billingEmail
   * is only a fallback for orders created outside online checkout (POS/manual).
   */
  private async resolveOrderCustomerEmail(
    companyId: string,
    order: { checkout_id?: string | null; customer_id?: string | null },
  ): Promise<string | null> {
    const checkoutId = order.checkout_id ?? null;
    if (checkoutId) {
      const [checkout] = await this.db
        .select({ email: checkouts.email })
        .from(checkouts)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();
      if (checkout?.email) return checkout.email;
    }

    const customerId = order.customer_id ?? null;
    if (customerId) {
      const [customer] = await this.db
        .select({ email: customers.billingEmail })
        .from(customers)
        .where(
          and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
        )
        .execute();
      if (customer?.email) return customer.email;
    }

    return null;
  }

  /**
   * The customer's first name, for the email greeting: the online
   * checkout's own address first (online orders have no customerId), then
   * the customer record for POS and manual orders.
   */
  private async resolveOrderCustomerFirstName(
    companyId: string,
    order: { checkout_id?: string | null; customer_id?: string | null },
  ): Promise<string | null> {
    if (order.checkout_id) {
      const [checkout] = await this.db
        .select({
          shipping: checkouts.shippingAddress,
          billing: checkouts.billingAddress,
        })
        .from(checkouts)
        .where(
          and(
            eq(checkouts.companyId, companyId),
            eq(checkouts.id, order.checkout_id),
          ),
        )
        .execute();
      const name =
        checkout?.shipping?.firstName ?? checkout?.billing?.firstName;
      if (typeof name === 'string' && name.trim()) return name.trim();
    }

    if (order.customer_id) {
      const [customer] = await this.db
        .select({ firstName: customers.firstName })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            eq(customers.id, order.customer_id),
          ),
        )
        .execute();
      if (customer?.firstName?.trim()) return customer.firstName.trim();
    }

    return null;
  }

  /** The order's store, for payments saved before they carried one. */
  private async getOrderStoreId(
    companyId: string,
    orderId: string,
  ): Promise<string | null> {
    const [order] = await this.db
      .select({ storeId: orders.storeId })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
    return order?.storeId ?? null;
  }

  private async getStore(companyId: string, storeId?: string | null) {
    if (!storeId) return null;
    const [store] = await this.db
      .select({ name: stores.name, storeEmail: stores.storeEmail })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .execute();
    return store ?? null;
  }

  /**
   * Shared by both the gateway (Paystack) and bank-transfer confirmation
   * paths — the customer never gets an email today; this is the one place
   * that fixes that for both. Never throws: an email hiccup must not affect
   * the payment/order state that already committed.
   */
  private async sendPaymentConfirmedCustomerEmail(
    companyId: string,
    input: {
      orderId: string | null;
      orderNumber: string | null;
      checkoutId?: string | null;
      customerId?: string | null;
      storeId?: string | null;
      amountMinor: number;
      currency: string;
      method:
        | 'bank_transfer'
        | 'gateway'
        | 'cash'
        | 'card_manual'
        | 'other'
        | 'store_credit';
      paidAt: string | null;
      /** Fallback recipient — e.g. Paystack's own verified customer email
       * — used only when checkouts.email/customers.billingEmail don't
       * resolve (e.g. pickup checkouts that never captured an email). */
      fallbackEmail?: string | null;
    },
  ) {
    try {
      if (!input.orderNumber || !input.orderId) {
        console.warn(
          'Skipped order payment confirmed email: missing orderId/orderNumber',
          { companyId, ...input },
        );
        return;
      }

      const email =
        (await this.resolveOrderCustomerEmail(companyId, {
          checkout_id: input.checkoutId ?? null,
          customer_id: input.customerId ?? null,
        })) ??
        input.fallbackEmail ??
        null;
      if (!email) {
        console.warn(
          'Skipped order payment confirmed email: no resolvable customer email',
          {
            companyId,
            orderNumber: input.orderNumber,
            checkoutId: input.checkoutId ?? null,
            customerId: input.customerId ?? null,
          },
        );
        return;
      }

      const storeId =
        input.storeId ?? (await this.getOrderStoreId(companyId, input.orderId));
      const [store, customerName] = await Promise.all([
        this.getStore(companyId, storeId),
        this.resolveOrderCustomerFirstName(companyId, {
          checkout_id: input.checkoutId ?? null,
          customer_id: input.customerId ?? null,
        }),
      ]);

      await this.paymentConfirmedEmail.sendOrderPaymentConfirmedEmail({
        toEmail: email,
        companyId,
        storeId,
        orderId: input.orderId,
        orderNumber: input.orderNumber,
        amount: input.amountMinor / 100,
        currency: input.currency,
        method: input.method,
        paidAt: input.paidAt,
        storeName: store?.name,
        customerName,
      });
    } catch (error) {
      console.error('Failed to send order payment confirmed email:', error);
    }
  }

  /**
   * Manual "Email Receipt" action from the admin payments table. Unlike
   * sendPaymentConfirmedCustomerEmail (silent, fire-and-forget on the
   * automatic payment-confirmed paths), this is user-initiated — errors
   * propagate so the admin sees the send actually failed.
   */
  async sendReceiptEmail(companyId: string, paymentId: string) {
    const [payment] = await this.db
      .select({
        id: payments.id,
        orderId: payments.orderId,
        storeId: payments.storeId,
        method: payments.method,
        currency: payments.currency,
        amountMinor: payments.amountMinor,
        confirmedAt: payments.confirmedAt,
        receivedAt: payments.receivedAt,
      })
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    if (!payment.orderId) {
      throw new BadRequestException(
        'This payment is not linked to an order, so there is no order confirmation to email.',
      );
    }

    const [order] = await this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        checkoutId: orders.checkoutId,
        customerId: orders.customerId,
        storeId: orders.storeId,
      })
      .from(orders)
      .where(
        and(eq(orders.companyId, companyId), eq(orders.id, payment.orderId)),
      )
      .execute();

    if (!order) {
      throw new NotFoundException('Order not found for this payment');
    }

    const email = await this.resolveOrderCustomerEmail(companyId, {
      checkout_id: order.checkoutId,
      customer_id: order.customerId,
    });
    if (!email) {
      throw new BadRequestException(
        'No email address is on file for this order — cannot send a receipt.',
      );
    }

    // Payments recorded against an invoice used to be saved without a
    // store; the order still knows it.
    const storeId = payment.storeId ?? order.storeId ?? null;
    const [store, customerName] = await Promise.all([
      this.getStore(companyId, storeId),
      this.resolveOrderCustomerFirstName(companyId, {
        checkout_id: order.checkoutId,
        customer_id: order.customerId,
      }),
    ]);

    // The email type's method union (bank_transfer/gateway/cash/
    // card_manual/other) has no pos or manual. 'pos' is the till's card
    // machine (cash and transfers at the till keep their own methods), so
    // it reads as Card rather than the bare "Payment".
    const method =
      payment.method === 'manual' || payment.method === 'pos'
        ? 'card_manual'
        : payment.method;

    // Attach the actual receipt PDF so the customer can grab it straight
    // from the email — no detour back through the storefront just to
    // download a receipt. Reuses the same PDF the "Print Receipt" action
    // generates, and persists it the same way so a re-send doesn't leave
    // an orphaned file.
    const { pdfUrl, storageKey } =
      await this.paymentReceipt.generateReceiptPdfUrl(companyId, paymentId);
    await this.paymentReceipt.attachPdfToReceiptByPaymentId(
      companyId,
      paymentId,
      pdfUrl,
      storageKey,
    );

    await this.paymentConfirmedEmail.sendOrderPaymentConfirmedEmail({
      toEmail: email,
      companyId,
      storeId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      receiptPdfUrl: pdfUrl,
      amount: payment.amountMinor / 100,
      currency: payment.currency,
      method,
      paidAt:
        (payment.confirmedAt ?? payment.receivedAt)?.toISOString() ?? null,
      storeName: store?.name,
      customerName,
    });

    return { toEmail: email };
  }

  // Get Payments, List Payments, etc. can be added here

  /**
   * Payments newest first. With a store, its orders' payments plus those on
   * its invoices that have no order. `q` matches the order #, invoice #,
   * reference or customer name; `withCount` adds the total, for paging.
   */
  async listPayments(companyId: string, filter: ListPaymentsQueryInput) {
    const conditions: SQL[] = [eq(payments.companyId, companyId)];

    // Who paid: the invoice's Bill To, else the linked customer, else the
    // name on the order's address (a guest checkout).
    const addressName = (address: typeof orders.shippingAddress) =>
      sql`nullif(trim(concat_ws(' ', ${address}->>'firstName', ${address}->>'lastName')), '')`;
    const customerName = sql<string | null>`coalesce(
      nullif(trim(${invoices.customerSnapshot}->>'name'), ''),
      nullif(trim(${customers.displayName}), ''),
      ${addressName(orders.shippingAddress)},
      ${addressName(orders.billingAddress)}
    )`;

    if (filter.invoiceId)
      conditions.push(eq(payments.invoiceId, filter.invoiceId));
    if (filter.orderId) conditions.push(eq(payments.orderId, filter.orderId));
    if (filter.method?.length)
      conditions.push(
        inArray(
          payments.method,
          filter.method as (typeof payments.method.enumValues)[number][],
        ),
      );
    if (filter.storeId)
      conditions.push(
        sql`coalesce(${orders.storeId}, ${invoices.storeId}) = ${filter.storeId}`,
      );
    // The location dropdown: the payment's order's location, else its
    // invoice's order's, else the invoice's quote's. A payment with none
    // of these shows only under All locations.
    if (filter.locationId)
      conditions.push(
        sql`coalesce(
          ${orders.originInventoryLocationId},
          (select o2.origin_inventory_location_id from orders o2
            where o2.id = ${invoices.orderId}),
          (select q.location_id from quote_requests q
            where q.id = ${invoices.quoteRequestId})
        ) = ${filter.locationId}::uuid`,
      );

    const q = filter.q?.trim();
    if (q) {
      const like = `%${q}%`;
      conditions.push(sql`(
        ${orders.orderNumber} ILIKE ${like}
        OR ${invoices.number} ILIKE ${like}
        OR ${payments.reference} ILIKE ${like}
        OR ${payments.providerRef} ILIKE ${like}
        OR ${customerName} ILIKE ${like}
      )`);
    }

    const where = and(...conditions);
    const invoiceJoin = and(
      eq(invoices.id, payments.invoiceId),
      eq(invoices.companyId, payments.companyId),
    );
    const orderJoin = and(
      eq(orders.id, payments.orderId),
      eq(orders.companyId, payments.companyId),
    );
    const customerJoin = and(
      eq(
        customers.id,
        sql`coalesce(${orders.customerId}, ${invoices.customerId})`,
      ),
      eq(customers.companyId, payments.companyId),
    );

    let query = this.db
      .select({
        // ── existing payment fields ──
        id: payments.id,
        companyId: payments.companyId,
        orderId: payments.orderId,
        invoiceId: payments.invoiceId,
        method: payments.method,
        status: payments.status,
        currency: payments.currency,
        amountMinor: payments.amountMinor,
        reference: payments.reference,
        provider: payments.provider,
        providerRef: payments.providerRef,
        providerEventId: payments.providerEventId,
        receivedAt: payments.receivedAt,
        confirmedAt: payments.confirmedAt,
        createdByUserId: payments.createdByUserId,
        confirmedByUserId: payments.confirmedByUserId,
        meta: payments.meta,
        createdAt: payments.createdAt,

        // ── the account it went into ──
        bankAccountId: payments.bankAccountId,
        bankAccountLabel: bankAccounts.label,
        bankAccountBankName: bankAccounts.bankName,

        // ── enriched from invoice ──
        invoiceNumber: invoices.number,
        invoiceStatus: invoices.status,
        invoiceMeta: invoices.meta,
        customerSnapshot: invoices.customerSnapshot,
        supplierSnapshot: invoices.supplierSnapshot,

        // ── enriched from order ──
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,

        customerId: sql<
          string | null
        >`coalesce(${orders.customerId}, ${invoices.customerId})`,
        customerName,
      })
      .from(payments)
      .leftJoin(invoices, invoiceJoin)
      .leftJoin(orders, orderJoin)
      .leftJoin(customers, customerJoin)
      .leftJoin(
        bankAccounts,
        and(
          eq(bankAccounts.id, payments.bankAccountId),
          eq(bankAccounts.companyId, payments.companyId),
        ),
      )
      .where(where)
      // id breaks ties so pages never repeat or skip a payment
      .orderBy(desc(payments.createdAt), desc(payments.id))
      .$dynamic();

    if (filter.limit) query = query.limit(filter.limit);
    if (filter.offset) query = query.offset(filter.offset);

    const rows = await query.execute();
    if (!filter.withCount) return rows;

    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(payments)
      .leftJoin(invoices, invoiceJoin)
      .leftJoin(orders, orderJoin)
      .leftJoin(customers, customerJoin)
      .where(where)
      .execute();

    return {
      rows,
      count,
      limit: filter.limit ?? null,
      offset: filter.offset ?? 0,
    };
  }

  /**
   * Stripe/Zoho-style: record a (manual) payment against an invoice (partial supported).
   * Also optionally attaches evidence (PDF/image) in the same call.
   */
  async recordInvoicePayment(
    dto: RecordInvoicePaymentInput,
    companyId: string,
    userId: string,
  ) {
    // The order's own payments go to the invoice first (a transfer
    // confirmed on the order before the invoice was issued), committed on
    // their own: if they cover it, the same money isn't recorded again.
    const fromOrder = await this.db.transaction((tx) =>
      applyOrderPaymentsToInvoiceTx(tx, {
        companyId,
        invoiceId: dto.invoiceId,
        userId,
      }),
    );
    if (fromOrder.appliedMinor > 0) {
      const [after] = await this.db
        .select({
          totalMinor: invoices.totalMinor,
          paidMinor: invoices.paidMinor,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, dto.invoiceId),
          ),
        )
        .execute();
      if (after && Number(after.paidMinor) >= Number(after.totalMinor)) {
        throw new BadRequestException(
          `This invoice is already paid by ${describeAppliedOrderPayments(fromOrder.applied, fromOrder.currency)} on the order. That payment now settles it, so nothing more was recorded.`,
        );
      }
    }

    let afterCommit = () => undefined as void;
    const result = await this.db.transaction(async (tx) => {
      // 1) Lock invoice
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, dto.invoiceId),
          ),
        )
        .execute();

      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === 'void')
        throw new BadRequestException('Cannot pay a void invoice');

      afterCommit = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        inv.orderId,
      );

      const currency = dto.currency.toUpperCase();
      if (inv.currency !== currency)
        throw new BadRequestException('Currency mismatch');

      if (inv.status === 'draft')
        throw new BadRequestException('Issue invoice before recording payment');

      // 2) Convert major -> minor
      const requestedMinor = Math.round(Number(dto.amount) * 100);
      if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) {
        throw new BadRequestException('Amount must be > 0');
      }

      const totalMinor = Number(inv.totalMinor ?? 0);
      const alreadyPaid = Number(inv.paidMinor ?? 0);
      const invoiceRemaining = Math.max(totalMinor - alreadyPaid, 0);
      if (invoiceRemaining <= 0)
        throw new BadRequestException('Invoice already fully paid');

      // The customer whose store credit pays, or holds what's paid extra.
      let creditCustomerId: string | null = (inv as any).customerId ?? null;
      if (!creditCustomerId && inv.orderId) {
        const [ord] = await tx
          .select({ customerId: orders.customerId })
          .from(orders)
          .where(
            and(eq(orders.companyId, companyId), eq(orders.id, inv.orderId)),
          )
          .execute();
        creditCustomerId = ord?.customerId ?? null;
      }
      const { appliedMinor, extraMinor } = this.planStoreCredit({
        method: dto.method,
        requestedMinor,
        remainingMinor: invoiceRemaining,
        customerId: creditCustomerId,
        creditExtra: dto.creditExtra,
        exceedsMessage: `Amount exceeds invoice balance (${invoiceRemaining}).`,
      });

      // 3) Create payment
      const bankAccountId = await resolveReceivedInto(tx, {
        companyId,
        storeId: inv.storeId ?? null,
        method: dto.method,
        bankAccountId: dto.bankAccountId,
      });

      const [p] = await tx
        .insert(payments)
        .values({
          companyId,
          orderId: inv.orderId ?? null,
          invoiceId: dto.invoiceId,
          // Without it the receipt email can't find its store ("Your
          // store", no logo) and store-scoped payment lists miss it.
          storeId: inv.storeId ?? null,
          method: dto.method,
          bankAccountId,
          status: 'succeeded',
          currency,
          amountMinor: requestedMinor,
          reference: dto.reference ?? null,
          meta: dto.meta ?? null,
          receivedAt: new Date(),
          confirmedAt: new Date(),
          createdByUserId: userId,
          confirmedByUserId: userId,
        } as any)
        .returning({ id: payments.id })
        .execute();

      // fetch orderNumber
      let orderNumber: string | null = null;
      if (inv.orderId) {
        const [ord] = await tx
          .select({ orderNumber: orders.orderNumber })
          .from(orders)
          .where(
            and(eq(orders.companyId, companyId), eq(orders.id, inv.orderId)),
          )
          .execute();

        orderNumber = ord?.orderNumber ?? null;
      }

      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: p.id,
        invoiceId: dto.invoiceId,
        orderId: inv.orderId ?? null,
        invoiceNumber: (inv as any).number ?? null,
        orderNumber,
        currency,
        amountMinor: requestedMinor,
        method: dto.method,
        reference: dto.reference ?? null,
        customerSnapshot: (inv as any).customerSnapshot ?? null,
        storeSnapshot: (inv as any).supplierSnapshot ?? null,
        meta: dto.meta ?? null,
        createdByUserId: userId,
      });

      // 4) Optional evidence upload
      let evidenceRow: any | null = null;
      if (dto.evidenceDataUrl) {
        evidenceRow = await this.uploadPaymentEvidenceTx(tx, {
          companyId,
          paymentId: p.id,
          userId,
          dataUrl: dto.evidenceDataUrl,
          fileName: dto.evidenceFileName,
          note: dto.evidenceNote,
        });
      }

      // 5) Allocation: what settles the invoice. Anything paid beyond it
      // is the customer's store credit, written below.
      await tx.insert(paymentAllocations).values({
        companyId,
        paymentId: p.id,
        invoiceId: dto.invoiceId,
        status: 'applied',
        amountMinor: appliedMinor,
        createdByUserId: userId,
      } as any);

      const creditEntryId = await this.applyStoreCreditInTx(tx, {
        companyId,
        customerId: creditCustomerId,
        method: dto.method,
        paymentId: p.id,
        orderId: inv.orderId ?? null,
        currency,
        appliedMinor,
        extraMinor,
        userId,
      });

      // 6) Update invoice totals/status
      const newPaid = alreadyPaid + appliedMinor;
      const newBalance = Math.max(totalMinor - newPaid, 0);
      const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';

      // The order's status after this payment, for its history: 'paid',
      // or the status it kept (an order awaiting dispatch stays so).
      let orderStatusAfter: string | null = null;
      if (newBalance === 0 && inv.orderId) {
        const updated = await tx.execute(
          sql`
          UPDATE orders
          SET paid_at = COALESCE(paid_at, NOW()),
              updated_at = NOW(),
              status = CASE
                WHEN status IN (${KEPT_ON_FULL_PAYMENT_SQL})
                THEN status
                ELSE 'paid'
              END
          WHERE id = ${inv.orderId}
            AND company_id = ${companyId}
          RETURNING status
        ` as any,
        );
        orderStatusAfter = (updated as any)?.rows?.[0]?.status ?? null;
      } else if (
        inv.orderId &&
        (await this.partPaidOutOfDraftInTx(tx, companyId, inv.orderId))
      ) {
        orderStatusAfter = 'pending_payment';
      }

      if (inv.orderId) {
        await tx.insert(orderEvents).values({
          companyId,
          orderId: inv.orderId,
          type: 'payment_recorded',
          fromStatus: null,
          toStatus: orderStatusAfter,
          actorUserId: userId,
          message: `Recorded ${paymentMethodInSentence(dto.method)} payment of ${(requestedMinor / 100).toFixed(2)} ${currency} against invoice${newBalance === 0 ? ' — invoice fully paid' : ''}${extraMinor > 0 ? ` — ${(extraMinor / 100).toFixed(2)} ${currency} kept as store credit` : ''}`,
        });
      }

      await tx
        .update(invoices)
        .set({
          paidMinor: newPaid,
          balanceMinor: newBalance,
          status: newStatus,
          updatedAt: new Date(),
        } as any)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, dto.invoiceId),
          ),
        )
        .execute();

      const [finalInvoice] = await tx
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, dto.invoiceId),
          ),
        )
        .execute();

      return {
        invoice: finalInvoice,
        paymentId: p.id,
        receipt,
        receiptId: receipt.id,
        appliedMinor,
        creditedMinor: extraMinor,
        creditEntryId,
        evidence: evidenceRow,
      };
    });

    afterCommit();
    if (result.creditEntryId) {
      void this.storeCredit.notifyIssued(companyId, result.creditEntryId);
    }

    this.events.emit('payment.succeeded', {
      companyId,
      paymentId: result.paymentId,
      orderId: result.invoice?.orderId ?? null,
      invoiceId: dto.invoiceId,
    });

    // ✅ After transaction commits — safe to fire notification
    await this.auditService.logAction({
      action: 'create',
      entity: 'invoice_payment',
      entityId: result.paymentId,
      userId,
      details: 'Recorded invoice payment',
      changes: {
        companyId,
        invoiceId: dto.invoiceId,
        orderId: result.invoice?.orderId ?? null,
        paymentId: result.paymentId,
        amountMinor: result.appliedMinor,
      },
    });

    this.notifications
      .create({
        companyId,
        storeId: result.invoice?.storeId ?? null,
        type: 'payment_received',
        title: 'Payment received',
        body: `${
          result.receipt?.orderNumber
            ? `Order #${result.receipt.orderNumber}`
            : result.receipt?.invoiceNumber
              ? `Invoice ${result.receipt.invoiceNumber}`
              : 'Payment'
        } — ${dto.currency} ${dto.amount.toLocaleString()}`,
        data: {
          invoiceId: dto.invoiceId,
          paymentId: result.paymentId,
          amountMinor: result.appliedMinor,
          orderNumber: result.receipt?.orderNumber ?? null,
          invoiceNumber: result.receipt?.invoiceNumber ?? null,
        },
        channel: 'both',
      })
      .catch(console.error);

    return result;
  }

  /**
   * Gateway success (Paystack) with normalized provider events:
   * idempotent via payment_provider_events(companyId, provider, providerRef)
   */
  async handlePaystackSuccess(
    dto: PaystackSuccessInput,
    companyId: string,
    userId: string,
  ) {
    let afterCommit = () => undefined as void;
    const result = await this.db.transaction(async (tx) => {
      const provider = 'paystack';
      const providerRef = dto.providerRef;

      if (!providerRef)
        throw new BadRequestException('providerRef is required');

      // Idempotency
      const [existingEvent] = await tx
        .select()
        .from(paymentProviderEvents)
        .where(
          and(
            eq(paymentProviderEvents.companyId, companyId),
            eq(paymentProviderEvents.provider, provider),
            eq(paymentProviderEvents.providerRef, providerRef),
          ),
        )
        .execute();

      if (existingEvent?.paymentId) {
        return { paymentId: existingEvent.paymentId, alreadyProcessed: true };
      }

      const [evt] = existingEvent
        ? [existingEvent]
        : await tx
            .insert(paymentProviderEvents)
            .values({
              companyId,
              provider,
              providerRef,
              providerEventId: (dto as any).providerEventId ?? null,
              payload: dto.meta ?? null,
            } as any)
            .returning()
            .execute();

      const amountMinor = Math.trunc(Number(dto.amountMinor));
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        throw new BadRequestException('Invalid amountMinor');
      }

      afterCommit = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        dto.orderId,
      );

      // Enterprise always gets real invoicing; every other tier is
      // opt-in via billing.invoicing_enabled (see isInvoicingEnabled) —
      // off by default, matching the admin order-flow's own gate in
      // ManualOrdersService.
      const [sub] = await tx
        .select({ planName: subscriptionPlans.name })
        .from(companySubscriptions)
        .innerJoin(
          subscriptionPlans,
          eq(companySubscriptions.planId, subscriptionPlans.id),
        )
        .where(eq(companySubscriptions.companyId, companyId))
        .limit(1)
        .execute();

      const invoicingSetting = await this.companySettings.getSetting(
        companyId,
        INVOICING_ENABLED_SETTING_KEY,
      );

      const invoicingEnabled = isInvoicingEnabled(
        sub?.planName,
        invoicingSetting,
      );

      if (!invoicingEnabled) {
        // No-invoice path — mirrors PaymentService.recordOrderPayment's
        // shape: payment linked directly to the order, no invoice row.
        const [order] = await tx
          .select({ orderNumber: orders.orderNumber, storeId: orders.storeId })
          .from(orders)
          .where(
            and(eq(orders.id, dto.orderId), eq(orders.companyId, companyId)),
          )
          .execute();

        if (!order) throw new BadRequestException('Order not found');

        const [p] = await tx
          .insert(payments)
          .values({
            companyId,
            orderId: dto.orderId,
            invoiceId: null,
            storeId: order.storeId ?? null,
            method: 'gateway',
            status: 'succeeded',
            currency: dto.currency,
            amountMinor,
            reference: providerRef,
            meta: dto.meta ?? null,
            receivedAt: new Date(),
            confirmedAt: new Date(),
            createdByUserId: userId,
            confirmedByUserId: userId,
          } as any)
          .returning({ id: payments.id })
          .execute();

        const receipt = await this.createReceiptForPaymentTx(tx, {
          companyId,
          paymentId: p.id,
          invoiceId: null,
          orderId: dto.orderId,
          orderNumber: order.orderNumber ?? null,
          currency: dto.currency,
          amountMinor,
          method: 'gateway',
          reference: providerRef,
          meta: dto.meta ?? null,
          createdByUserId: userId,
        });

        await tx
          .update(paymentProviderEvents)
          .set({ paymentId: p.id } as any)
          .where(eq(paymentProviderEvents.id, evt.id))
          .execute();

        await tx
          .update(orders)
          .set({ status: 'paid', paidAt: new Date(), updatedAt: new Date() })
          .where(
            and(eq(orders.id, dto.orderId), eq(orders.companyId, companyId)),
          )
          .execute();

        return {
          invoice: null,
          paymentId: p.id,
          receipt,
          alreadyProcessed: false,
        };
      }

      // Create draft invoice + issue (existing invoicing-enabled behavior)
      const inv = await this.invoiceService.createDraftFromOrder(
        {
          orderId: dto.orderId,
          storeId: dto.storeId ?? null,
          currency: dto.currency,
          type: 'invoice',
        } as any,
        companyId,
        { tx },
      );

      const issued = await this.invoiceService.issueInvoice(
        inv.id,
        { storeId: inv.storeId ?? null },
        companyId,
        userId,
        { tx },
      );

      const [p] = await tx
        .insert(payments)
        .values({
          companyId,
          method: 'gateway',
          status: 'succeeded',
          currency: dto.currency,
          amountMinor,
          reference: providerRef,
          meta: dto.meta ?? null,
          receivedAt: new Date(),
          confirmedAt: new Date(),
          createdByUserId: userId,
          confirmedByUserId: userId,
        } as any)
        .returning({ id: payments.id })
        .execute();

      // fetch invoice number (issued invoice should have number)
      const [issuedInv] = await tx
        .select({
          id: invoices.id,
          number: invoices.number,
          orderId: invoices.orderId,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, (issued as any).id),
          ),
        )
        .execute();

      let orderNumber: string | null = null;
      if (issuedInv?.orderId) {
        const [ord] = await tx
          .select({ orderNumber: orders.orderNumber })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.id, issuedInv.orderId),
            ),
          )
          .execute();
        orderNumber = ord?.orderNumber ?? null;
      }

      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: p.id,

        invoiceId: issuedInv?.id ?? null,
        orderId: issuedInv?.orderId ?? null,

        invoiceNumber: issuedInv?.number ?? null,
        orderNumber,

        currency: dto.currency,
        amountMinor,
        method: 'gateway',
        reference: providerRef,

        meta: dto.meta ?? null,
        createdByUserId: userId,
      });

      await tx
        .update(paymentProviderEvents)
        .set({ paymentId: p.id } as any)
        .where(eq(paymentProviderEvents.id, evt.id))
        .execute();

      await this.allocatePaymentToInvoiceTx(tx, {
        companyId,
        invoiceId: (issued as any).id,
        paymentId: p.id,
        amountMinor,
        createdByUserId: userId,
      });

      const [finalInvoice] = await tx
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.id, (issued as any).id),
          ),
        )
        .execute();

      return {
        invoice: finalInvoice,
        paymentId: p.id,
        receipt,
        alreadyProcessed: false,
      };
    });

    afterCommit();

    if (!result.alreadyProcessed) {
      this.events.emit('payment.succeeded', {
        companyId,
        paymentId: result.paymentId,
        orderId: dto.orderId,
        invoiceId: result.invoice?.id ?? null,
      });
    }

    return result;
  }

  // ----------------------------
  // Private helpers
  // ----------------------------

  private async uploadPaymentEvidenceTx(
    tx: any,
    args: {
      companyId: string;
      paymentId: string;
      userId: string;
      dataUrl: string;
      fileName?: string;
      note?: string;
    },
  ) {
    const m = (args.dataUrl ?? '').match(/^data:([^;]+);base64,(.+)$/);
    if (!m) throw new BadRequestException('Invalid evidenceDataUrl');

    const mimeType = m[1];
    const base64 = m[2];
    const buffer = Buffer.from(base64, 'base64');

    const isPdf = mimeType === 'application/pdf';
    const isImage = mimeType.startsWith('image/');
    if (!isPdf && !isImage) {
      throw new BadRequestException('Evidence must be a PDF or image');
    }

    const ext =
      mimeType === 'application/pdf'
        ? 'pdf'
        : mimeType === 'image/png'
          ? 'png'
          : mimeType === 'image/webp'
            ? 'webp'
            : mimeType === 'image/jpeg'
              ? 'jpg'
              : 'bin';

    const safeName = (
      args.fileName?.trim() || `evidence-${Date.now()}.${ext}`
    ).replace(/[^\w.\-() ]+/g, '_');

    const key = `companies/${args.companyId}/payments/${args.paymentId}/evidence/${safeName}`;

    const { url } = await this.aws.uploadPublicObject({
      key,
      body: buffer,
      contentType: mimeType,
    });

    // Insert into normalized table
    const [row] = await tx
      .insert(paymentFiles)
      .values({
        companyId: args.companyId,
        paymentId: args.paymentId,
        url,
        fileName: safeName,
        mimeType,
        sizeBytes: buffer.length,
        uploadedByUserId: args.userId,
        note: args.note ?? null, // remove if your schema doesn't have note
      } as any)
      .returning()
      .execute();

    return row;
  }

  private async allocatePaymentToInvoiceTx(
    tx: any,
    dto: {
      companyId: string;
      invoiceId: string;
      paymentId: string;
      amountMinor: number;
      createdByUserId: string;
    },
  ) {
    const [inv] = await tx.execute(
      sql`
        SELECT * FROM invoices
        WHERE id = ${dto.invoiceId} AND company_id = ${dto.companyId}
        FOR UPDATE
      ` as any,
    );

    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'void')
      throw new BadRequestException('Cannot pay a void invoice');

    const totalMinor = Number(inv.total_minor ?? 0);
    const alreadyPaid = Number(inv.paid_minor ?? 0);
    const invoiceRemaining = Math.max(totalMinor - alreadyPaid, 0);

    const requested = Math.max(0, Math.trunc(dto.amountMinor));
    if (requested <= 0) throw new BadRequestException('Amount must be > 0');
    if (invoiceRemaining <= 0) return;

    const applied = Math.min(requested, invoiceRemaining);
    if (applied <= 0) return;

    await tx.insert(paymentAllocations).values({
      companyId: dto.companyId,
      paymentId: dto.paymentId,
      invoiceId: dto.invoiceId,
      status: 'applied',
      amountMinor: applied,
      createdByUserId: dto.createdByUserId,
    } as any);

    const newPaid = alreadyPaid + applied;
    const newBalance = Math.max(totalMinor - newPaid, 0);
    const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';

    if (newBalance === 0 && (inv.order_id ?? inv.orderId)) {
      await tx.execute(
        sql`
      UPDATE orders
      SET paid_at = COALESCE(paid_at, NOW()),
          updated_at = NOW(),
          status = CASE
            WHEN status IN (${KEPT_ON_FULL_PAYMENT_SQL})
            THEN status
            ELSE 'paid'
          END
      WHERE id = ${inv.order_id ?? inv.orderId}
        AND company_id = ${dto.companyId}
    ` as any,
      );
    }

    await tx
      .update(invoices)
      .set({
        paidMinor: newPaid,
        balanceMinor: newBalance,
        status: newStatus,
        updatedAt: new Date(),
      } as any)
      .where(eq(invoices.id, dto.invoiceId))
      .execute();
  }

  private async createReceiptForPaymentTx(
    tx: any,
    args: {
      companyId: string;
      paymentId: string;

      invoiceId?: string | null;
      orderId?: string | null;

      invoiceNumber?: string | null;
      orderNumber?: string | null;

      currency: string;
      amountMinor: number;
      method: any;
      reference?: string | null;

      customerSnapshot?: any;
      storeSnapshot?: any;
      meta?: any;

      createdByUserId?: string | null;
    },
  ) {
    // idempotency: already exists
    const [existing] = await tx
      .select()
      .from(paymentReceipts)
      .where(
        and(
          eq(paymentReceipts.companyId, args.companyId),
          eq(paymentReceipts.paymentId, args.paymentId),
        ),
      )
      .execute();

    if (existing) return existing;

    const storeId = await resolveReceiptStoreIdTx(tx, args.companyId, {
      paymentId: args.paymentId,
      invoiceId: args.invoiceId,
      orderId: args.orderId,
    });
    const { sequenceNumber: seq, receiptNumber } = await nextReceiptNumberTx(
      tx,
      args.companyId,
      storeId,
    );

    const [row] = await tx
      .insert(paymentReceipts)
      .values({
        companyId: args.companyId,
        storeId,
        paymentId: args.paymentId,

        invoiceId: args.invoiceId ?? null,
        orderId: args.orderId ?? null,

        invoiceNumber: args.invoiceNumber ?? null,
        orderNumber: args.orderNumber ?? null,

        sequenceNumber: seq,
        receiptNumber,

        currency: args.currency,
        amountMinor: args.amountMinor,

        method: args.method,
        reference: args.reference ?? null,

        customerSnapshot: args.customerSnapshot ?? null,
        storeSnapshot: args.storeSnapshot ?? null,
        meta: args.meta ?? null,

        issuedAt: new Date(),
        createdByUserId: args.createdByUserId ?? null,
      } as any)
      .returning()
      .execute();

    return row;
  }

  async finalizePendingBankTransferPayment(
    dto: FinalizeBankTransferPaymentInput,
    companyId: string,
    userId: string,
  ) {
    let afterCommit = () => undefined as void;
    const result = await this.db.transaction(async (tx) => {
      // 1) lock payment
      const payRes = await tx.execute(
        sql`
      SELECT * FROM payments
      WHERE id = ${dto.paymentId} AND company_id = ${companyId}
      FOR UPDATE
    ` as any,
      );
      const p = (payRes as any)?.rows?.[0] ?? null;
      if (!p) throw new NotFoundException('Payment not found');

      // idempotent: already finalized
      if (p.status === 'succeeded') {
        const [existingReceipt] = await tx
          .select()
          .from(paymentReceipts)
          .where(
            and(
              eq(paymentReceipts.companyId, companyId),
              eq(paymentReceipts.paymentId, p.id),
            ),
          )
          .execute();

        return {
          paymentId: p.id,
          receipt: existingReceipt ?? null,
          alreadyConfirmed: true,
        };
      }

      if (p.method !== 'bank_transfer') {
        throw new BadRequestException('Payment is not a bank transfer');
      }
      if (p.status !== 'pending') {
        throw new BadRequestException(
          `Payment must be pending (got ${p.status})`,
        );
      }

      // 2) invoice must exist
      const invoiceId = p.invoice_id ?? null;
      if (!invoiceId) {
        throw new BadRequestException('Payment is missing invoiceId');
      }

      const invRes = await tx.execute(
        sql`
      SELECT * FROM invoices
      WHERE id = ${invoiceId} AND company_id = ${companyId}
      FOR UPDATE
    ` as any,
      );
      const inv = (invRes as any)?.rows?.[0] ?? null;
      if (!inv) throw new NotFoundException('Invoice not found');

      if (inv.status === 'void') {
        throw new BadRequestException(
          'Cannot confirm payment for a void invoice',
        );
      }

      afterCommit = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        inv.order_id ?? inv.orderId ?? null,
      );

      if (inv.status === 'draft') {
        const issued = await this.invoiceService.issueInvoice(
          inv.id,
          { storeId: inv.store_id ?? null },
          companyId,
          userId,
          { tx },
        );
        (inv as any).number = (issued as any).number;
        (inv as any).status = (issued as any).status;
      }

      // 3) optional evidence upload
      if (dto.evidenceDataUrl) {
        await this.uploadPaymentEvidenceTx(tx, {
          companyId,
          paymentId: p.id,
          userId,
          dataUrl: dto.evidenceDataUrl,
          fileName: dto.evidenceFileName,
          note: dto.evidenceNote,
        });
      }

      // 4) decide applied amount
      const paymentAmountMinor = Math.trunc(Number(p.amount_minor ?? 0));
      if (!Number.isFinite(paymentAmountMinor) || paymentAmountMinor <= 0) {
        throw new BadRequestException('Payment amountMinor is invalid');
      }

      const appliedMinor =
        dto.amountMinorOverride !== undefined &&
        dto.amountMinorOverride !== null
          ? Math.trunc(Number(dto.amountMinorOverride))
          : paymentAmountMinor;

      if (!Number.isFinite(appliedMinor) || appliedMinor <= 0) {
        throw new BadRequestException('amountMinorOverride is invalid');
      }
      if (appliedMinor > paymentAmountMinor) {
        throw new BadRequestException(
          'amountMinorOverride cannot exceed payment amount',
        );
      }

      // 5) mark payment succeeded
      await tx
        .update(payments)
        .set({
          status: 'succeeded',
          reference:
            dto.reference !== undefined ? dto.reference : (p.reference ?? null),
          receivedAt: new Date(),
          confirmedAt: new Date(),
          confirmedByUserId: userId,
          updatedAt: new Date(),
        } as any)
        .where(eq(payments.id, p.id))
        .execute();

      // 6) allocate to invoice
      await this.allocatePaymentToInvoiceTx(tx, {
        companyId,
        invoiceId: inv.id,
        paymentId: p.id,
        amountMinor: appliedMinor,
        createdByUserId: userId,
      });

      // 7) order number
      let orderNumber: string | null = null;
      const orderId = (inv as any).order_id ?? null;
      if (orderId) {
        const [ord] = await tx
          .select({ orderNumber: orders.orderNumber })
          .from(orders)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
        orderNumber = ord?.orderNumber ?? null;
      }

      // 8) create receipt
      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: p.id,
        invoiceId: inv.id,
        orderId,
        invoiceNumber: (inv as any).number ?? null,
        orderNumber,
        currency: p.currency ?? inv.currency ?? 'NGN',
        amountMinor: appliedMinor,
        method: 'bank_transfer',
        reference: dto.reference ?? p.reference ?? null,
        customerSnapshot: inv.customer_snapshot ?? null,
        storeSnapshot: inv.supplier_snapshot ?? null,
        meta: p.meta ?? null,
        createdByUserId: userId,
      });

      return {
        paymentId: p.id,
        receiptId: receipt.id,
        receipt,
        alreadyConfirmed: false,
        storeId: inv.store_id ?? null,
        invoiceId: inv.id as string,
        orderId: (inv.order_id ?? null) as string | null,
      };
    });

    afterCommit();

    if (!result.alreadyConfirmed) {
      this.events.emit('payment.succeeded', {
        companyId,
        paymentId: result.paymentId,
        orderId: result.orderId ?? null,
        invoiceId: result.invoiceId ?? null,
      });
    }

    // ✅ After transaction commits
    if (!result.alreadyConfirmed) {
      this.notifications
        .create({
          companyId,
          storeId: (result as any).storeId ?? null,
          type: 'payment_received',
          title: 'Bank transfer confirmed',
          body: `${
            result.receipt?.orderNumber
              ? `Order #${result.receipt.orderNumber}`
              : result.receipt?.invoiceNumber
                ? `Invoice ${result.receipt.invoiceNumber}`
                : 'Payment'
          } — bank transfer confirmed`,
          data: {
            paymentId: result.paymentId,
            receiptId: result.receiptId,
            orderNumber: result.receipt?.orderNumber ?? null,
            invoiceNumber: result.receipt?.invoiceNumber ?? null,
          },
          channel: 'both',
        })
        .catch(console.error);
    }

    return result;
  }

  async finalizePendingOrderBankTransferPayment(
    dto: FinalizePendingOrderBankTransferPaymentInput,
    companyId: string,
    userId: string,
  ) {
    let afterCommit = () => undefined as void;
    const result = await this.db.transaction(async (tx) => {
      // 1) lock payment
      const payRes = await tx.execute(
        sql`
      SELECT * FROM payments
      WHERE id = ${dto.paymentId} AND company_id = ${companyId}
      FOR UPDATE
    ` as any,
      );

      const p = (payRes as any)?.rows?.[0] ?? null;
      if (!p) throw new NotFoundException('Payment not found');

      if (p.method !== 'bank_transfer') {
        throw new BadRequestException('Payment is not a bank transfer');
      }

      if (p.status === 'succeeded') {
        const [existingReceipt] = await tx
          .select()
          .from(paymentReceipts)
          .where(
            and(
              eq(paymentReceipts.companyId, companyId),
              eq(paymentReceipts.paymentId, p.id),
            ),
          )
          .execute();

        return {
          paymentId: p.id,
          receipt: existingReceipt ?? null,
          alreadyConfirmed: true,
        };
      }

      if (p.status !== 'pending') {
        throw new BadRequestException(
          `Payment must be pending (got ${p.status})`,
        );
      }

      if (!p.order_id) {
        throw new BadRequestException('Payment is not linked to an order');
      }

      afterCommit = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        p.order_id,
      );

      // 2) lock order
      const orderRes = await tx.execute(
        sql`
      SELECT * FROM orders
      WHERE id = ${p.order_id} AND company_id = ${companyId}
      FOR UPDATE
    ` as any,
      );

      const order = (orderRes as any)?.rows?.[0] ?? null;
      if (!order) throw new NotFoundException('Order not found');

      // 3) optionally require evidence
      if (dto.evidenceRequired) {
        const [file] = await tx
          .select({ id: paymentFiles.id })
          .from(paymentFiles)
          .where(
            and(
              eq(paymentFiles.companyId, companyId),
              eq(paymentFiles.paymentId, p.id),
            ),
          )
          .execute();

        if (!file) {
          throw new BadRequestException('No payment proof uploaded');
        }
      }

      // 4) mark payment succeeded
      await tx
        .update(payments)
        .set({
          status: 'succeeded',
          reference:
            dto.reference !== undefined ? dto.reference : (p.reference ?? null),
          receivedAt: new Date(),
          confirmedAt: new Date(),
          confirmedByUserId: userId,
          updatedAt: new Date(),
        } as any)
        .where(eq(payments.id, p.id))
        .execute();

      // 5) mark order paid — in full, except a booking's deposit: the same
      // carve-out as finalizeGatewayPaymentForOrder, so a booking paid a
      // deposit by transfer stays open for its balance on the day.
      let isOrderNowFullyPaid = true;
      if (await this.isBookingOrderInTx(tx, companyId, order.id)) {
        const orderTotalMinor =
          Number(order.total_minor ?? 0) ||
          Math.round(Number(order.total ?? 0) * 100);
        const paidRes = await tx.execute(
          sql`
          SELECT COALESCE(SUM(amount_minor), 0) AS paid
          FROM payments
          WHERE order_id = ${order.id}
            AND company_id = ${companyId}
            AND status = 'succeeded'
        ` as any,
        );
        const paidMinor = Number((paidRes as any)?.rows?.[0]?.paid ?? 0);
        isOrderNowFullyPaid =
          orderTotalMinor <= 0 || paidMinor >= orderTotalMinor;
      }

      if (isOrderNowFullyPaid) {
        await tx
          .update(orders)
          .set({
            status: 'paid',
            paidAt: new Date(),
            updatedAt: new Date(),
          } as any)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, order.id)))
          .execute();
      }

      const leftDraft =
        !isOrderNowFullyPaid &&
        (await this.partPaidOutOfDraftInTx(tx, companyId, order.id));

      await tx.insert(orderEvents).values({
        companyId,
        orderId: order.id,
        type: 'payment_recorded',
        fromStatus: order.status ?? null,
        toStatus: isOrderNowFullyPaid
          ? 'paid'
          : leftDraft
            ? 'pending_payment'
            : (order.status ?? null),
        actorUserId: userId ?? null,
        message: `Bank transfer payment confirmed${dto.reference ? ` (ref: ${dto.reference})` : ''}${isOrderNowFullyPaid ? '' : ' — deposit received'}`,
      });

      // An invoice already out for this order is paid by it, so staff
      // don't record the transfer again on the invoice.
      await applyOrderPaymentsToOpenInvoiceTx(tx, {
        companyId,
        orderId: order.id,
        userId,
      });

      // 6) create receipt
      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: p.id,
        invoiceId: null,
        orderId: order.id,
        invoiceNumber: null,
        orderNumber: order.order_number ?? order.orderNumber ?? null,
        currency: p.currency ?? order.currency ?? 'NGN',
        amountMinor: Number(p.amount_minor ?? 0),
        method: 'bank_transfer',
        reference: dto.reference ?? p.reference ?? null,
        customerSnapshot: null,
        storeSnapshot: null,
        meta: p.meta ?? null,
        createdByUserId: userId,
      });

      return {
        paymentId: p.id,
        receiptId: receipt.id,
        receipt,
        alreadyConfirmed: false,
        orderId: order.id,
        checkoutId: order.checkout_id ?? null,
        customerId: order.customer_id ?? null,
        storeId: order.store_id ?? null,
        amountMinor: Number(p.amount_minor ?? 0),
        currency: p.currency ?? order.currency ?? 'NGN',
      };
    });

    afterCommit();

    if (!result.alreadyConfirmed) {
      this.events.emit('payment.succeeded', {
        companyId,
        paymentId: result.paymentId,
        orderId: result.orderId ?? null,
        invoiceId: null,
      });
    }

    // ✅ After transaction commits
    if (!result.alreadyConfirmed) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'order_payment',
        entityId: result.paymentId,
        userId,
        details: 'Confirmed bank transfer payment',
        changes: {
          companyId,
          orderId: result.orderId,
          paymentId: result.paymentId,
          amountMinor: (result as any).amountMinor ?? 0,
        },
      });

      this.notifications
        .create({
          companyId,
          storeId: result.storeId,
          type: 'payment_received',
          title: 'Bank transfer confirmed',
          body: `Order #${result.receipt?.orderNumber ?? ''} — bank transfer confirmed`,
          data: {
            paymentId: result.paymentId,
            receiptId: result.receiptId,
            orderId: result.receipt?.orderId ?? null,
            orderNumber: result.receipt?.orderNumber ?? null,
          },
          channel: 'both',
        })
        .catch(console.error);

      void this.sendPaymentConfirmedCustomerEmail(companyId, {
        orderId: result.orderId ?? result.receipt?.orderId ?? null,
        orderNumber: result.receipt?.orderNumber ?? null,
        checkoutId: (result as any).checkoutId ?? null,
        customerId: (result as any).customerId ?? null,
        storeId: (result as any).storeId ?? null,
        amountMinor: (result as any).amountMinor ?? 0,
        currency: (result as any).currency ?? 'NGN',
        method: 'bank_transfer',
        paidAt: new Date().toISOString(),
      });
    }

    return result;
  }

  async finalizeGatewayPaymentForOrder(params: {
    companyId: string;
    storeId?: string | null;
    orderId: string;
    provider: string; // e.g. 'paystack'
    providerRef: string; // e.g. Paystack reference
    providerEventId?: string | null;
    amountMinor: number;
    currency: string;
    paidAt?: string | Date | null;
    meta?: any;
    confirmedByUserId?: string | null;
    /**
     * Split accounting, when the gateway settled to more than one party.
     * Recorded at write time because reconstructing it later means walking
     * the provider's API transaction by transaction — and a rate that has
     * since changed can't be recomputed from the amount alone.
     */
    platformFeeMinor?: number | null;
    gatewayFeeMinor?: number | null;
    merchantSettledMinor?: number | null;
    settlementModel?: string | null;
  }) {
    const {
      companyId,
      storeId,
      orderId,
      provider,
      providerRef,
      providerEventId = null,
      amountMinor,
      currency,
      paidAt = null,
      meta = null,
      confirmedByUserId = null,
      platformFeeMinor = null,
      gatewayFeeMinor = null,
      merchantSettledMinor = null,
      settlementModel = null,
    } = params;

    let afterCommit = () => undefined as void;
    const result = await this.db.transaction(async (tx) => {
      if (!orderId) throw new BadRequestException('orderId is required');
      if (!provider) throw new BadRequestException('provider is required');
      if (!providerRef)
        throw new BadRequestException('providerRef is required');

      const normalizedAmountMinor = Math.trunc(Number(amountMinor));
      if (
        !Number.isFinite(normalizedAmountMinor) ||
        normalizedAmountMinor <= 0
      ) {
        throw new BadRequestException('amountMinor must be greater than 0');
      }

      afterCommit = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        orderId,
      );

      // 1) lock order
      const orderRes = await tx.execute(
        sql`
        SELECT * FROM orders
        WHERE id = ${orderId} AND company_id = ${companyId}
        FOR UPDATE
      ` as any,
      );
      const order = (orderRes as any)?.rows?.[0] ?? null;

      if (!order) throw new NotFoundException('Order not found');

      // Guard against a caller-supplied amountMinor (e.g. taken from a
      // gateway metadata field an attacker could shape at initialize time)
      // being trusted for an order it doesn't actually belong to — the
      // amount that was verified as paid must match what this order
      // actually costs, or we silently mark underpaid orders as paid.
      //
      // Booking orders (an appointment's order) are the one
      // exception: a deposit is a legitimate partial gateway payment.
      // Every other order (the vast majority of live traffic) keeps the
      // original exact-match-only behavior completely unchanged — this
      // is a deliberate, narrow carve-out, not a general relaxation.
      const orderTotalMinor = Number(order.total_minor ?? 0);
      const isBookingOrder = await this.isBookingOrderInTx(
        tx,
        companyId,
        orderId,
      );

      if (orderTotalMinor > 0 && !isBookingOrder) {
        if (normalizedAmountMinor !== orderTotalMinor) {
          throw new BadRequestException(
            `Paid amount (${normalizedAmountMinor}) does not match order total (${orderTotalMinor})`,
          );
        }
      }

      // 2) lock/find payment row for this order
      //
      // NOTE: today there is exactly one payments row per order in the
      // gateway flow (created up front by checkout completion, status
      // 'pending', pre-filled with the full order total — see
      // checkout.service.ts). This ORDER BY makes that selection
      // deterministic instead of relying on an unordered LIMIT 1, so
      // that if a second payments row is ever added for an order (e.g. a
      // booking's balance payment, a future capability — not built yet)
      // this does not silently grab the wrong one. Preferring the
      // earliest 'pending' row keeps today's single-row behavior
      // byte-identical.
      const paymentRes = await tx.execute(
        sql`
        SELECT * FROM payments
        WHERE order_id = ${orderId} AND company_id = ${companyId}
        ORDER BY (status = 'pending') DESC, created_at ASC
        LIMIT 1
        FOR UPDATE
      ` as any,
      );
      const payment = (paymentRes as any)?.rows?.[0] ?? null;

      if (!payment) {
        throw new NotFoundException('Payment record not found for order');
      }

      // 3) idempotency: already finalized with same provider ref — this
      // MUST run before the booking remaining-balance check below, or a
      // retry of an already-succeeded payment would sum its own amount
      // as "already paid" and incorrectly reject itself as overpaying/
      // already-fully-paid instead of short-circuiting cleanly.
      if (
        payment.status === 'succeeded' &&
        payment.provider === provider &&
        payment.provider_ref === providerRef
      ) {
        const [existingReceipt] = await tx
          .select()
          .from(paymentReceipts)
          .where(
            and(
              eq(paymentReceipts.companyId, companyId),
              eq(paymentReceipts.paymentId, payment.id),
            ),
          )
          .execute();

        return {
          paymentId: payment.id,
          receipt: existingReceipt ?? null,
          alreadyProcessed: true,
        };
      }

      // 4) Optional extra idempotency guard:
      // if some other payment row already used this providerRef, stop here
      const [existingByProviderRef] = await tx
        .select({
          id: payments.id,
          orderId: payments.orderId,
          status: payments.status,
        })
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            eq(payments.provider, provider),
            eq(payments.providerRef, providerRef),
          ),
        )
        .execute();

      if (existingByProviderRef && existingByProviderRef.id !== payment.id) {
        return {
          paymentId: existingByProviderRef.id,
          receipt: null,
          alreadyProcessed: true,
        };
      }

      // For a booking order's partial (deposit) gateway payment, the
      // pre-created payments row was seeded with the FULL order total
      // (checkout.service.ts always fills amountMinor = order total at
      // creation, regardless of item type) — so it must not be trusted
      // as "the amount actually owed" here. Compare against what's
      // already succeeded for this order instead, mirroring
      // recordOrderPayment's remaining-balance calculation, so a
      // downward-tampered or genuinely-partial amount is validated
      // against reality rather than against that stale seeded value.
      //
      // Runs after both idempotency checks above (a retry of this exact
      // payment already returned by this point), so `payment` here is
      // guaranteed not yet 'succeeded' — safe to sum all 'succeeded' rows
      // for the order without excluding it.
      let remainingMinor = orderTotalMinor;
      if (isBookingOrder && orderTotalMinor > 0) {
        const alreadyPaidRes = await tx.execute(
          sql`
          SELECT COALESCE(SUM(amount_minor), 0) AS already_paid
          FROM payments
          WHERE order_id = ${orderId}
            AND company_id = ${companyId}
            AND status = 'succeeded'
        ` as any,
        );
        const alreadyPaidMinor = Number(
          (alreadyPaidRes as any)?.rows?.[0]?.already_paid ?? 0,
        );
        remainingMinor = Math.max(orderTotalMinor - alreadyPaidMinor, 0);

        if (remainingMinor <= 0) {
          throw new BadRequestException('Order is already fully paid');
        }
        if (normalizedAmountMinor > remainingMinor) {
          throw new BadRequestException(
            `Paid amount (${normalizedAmountMinor}) exceeds remaining balance (${remainingMinor})`,
          );
        }
      }

      const paidDate = paidAt ? new Date(paidAt) : new Date();

      // 5) update payment row
      await tx
        .update(payments)
        .set({
          storeId: storeId ?? payment.store_id ?? null,
          provider,
          providerRef,
          providerEventId: providerEventId ?? null,
          status: 'succeeded',
          currency,
          amountMinor: normalizedAmountMinor,
          reference: providerRef,
          receivedAt: paidDate,
          confirmedAt: new Date(),
          confirmedByUserId: confirmedByUserId ?? null,
          // Only written when the caller actually resolved a split — left
          // untouched otherwise, so a re-finalize can't blank figures a
          // previous call recorded.
          ...(platformFeeMinor !== null ? { platformFeeMinor } : {}),
          ...(gatewayFeeMinor !== null ? { gatewayFeeMinor } : {}),
          ...(merchantSettledMinor !== null ? { merchantSettledMinor } : {}),
          ...(settlementModel !== null ? { settlementModel } : {}),
          meta: {
            ...(payment.meta ?? {}),
            ...(meta ?? {}),
          },
        } as any)
        .where(eq(payments.id, payment.id))
        .execute();

      // 6) mark order paid — only when this payment actually settles the
      // order in full. For every non-booking order this is unconditionally
      // true today (step 1 already rejected anything but an exact match),
      // so this preserves existing behavior exactly. For a booking order's
      // deposit, the order must stay in its current pending status so a
      // later balance payment can still be recorded against it.
      const isOrderNowFullyPaid = isBookingOrder
        ? normalizedAmountMinor >= remainingMinor
        : true;

      if (isOrderNowFullyPaid) {
        await tx
          .update(orders)
          .set({
            status: 'paid',
            paidAt: paidDate,
            updatedAt: new Date(),
          } as any)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
      }

      const leftDraft =
        !isOrderNowFullyPaid &&
        (await this.partPaidOutOfDraftInTx(tx, companyId, orderId));

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'payment_recorded',
        fromStatus: order.status ?? null,
        toStatus: isOrderNowFullyPaid
          ? 'paid'
          : leftDraft
            ? 'pending_payment'
            : (order.status ?? null),
        actorUserId: confirmedByUserId ?? null,
        message: `${humanLabel(provider)} payment confirmed (ref: ${providerRef})${isOrderNowFullyPaid ? ' — order fully paid' : ' — deposit received'}`,
      });

      // An invoice already out for this order is paid by it.
      await applyOrderPaymentsToOpenInvoiceTx(tx, {
        companyId,
        orderId,
        userId: confirmedByUserId ?? null,
      });

      // 7) create receipt (idempotent)
      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: payment.id,

        invoiceId: null,
        orderId: order.id,

        invoiceNumber: null,
        orderNumber: order.order_number ?? order.orderNumber ?? null,

        currency,
        amountMinor: normalizedAmountMinor,
        method: 'gateway',
        reference: providerRef,

        customerSnapshot: null,
        storeSnapshot: null,
        meta: meta ?? null,

        createdByUserId: confirmedByUserId ?? null,
      });

      return {
        paymentId: payment.id,
        orderId: order.id,
        receipt,
        receiptId: receipt.id,
        alreadyProcessed: false,
        checkoutId: order.checkout_id ?? null,
        customerId: order.customer_id ?? null,
        storeId: storeId ?? order.store_id ?? null,
        amountMinor: normalizedAmountMinor,
        currency,
        // Callers (paystack.service.ts, stripe.service.ts) send an
        // "order paid" admin email right after this call — for a
        // booking deposit that hasn't happened yet, so they must check
        // this before sending that email instead of assuming every
        // successful call here means the order is fully paid.
        orderFullyPaid: isOrderNowFullyPaid,
      };
    });

    afterCommit();

    if (!result.alreadyProcessed) {
      this.events.emit('payment.succeeded', {
        companyId,
        paymentId: result.paymentId,
        orderId: result.orderId ?? null,
        invoiceId: null,
      });
    }

    // ✅ After transaction commits
    if (!result.alreadyProcessed) {
      void this.sendPaymentConfirmedCustomerEmail(companyId, {
        orderId: result.orderId ?? result.receipt?.orderId ?? null,
        orderNumber: result.receipt?.orderNumber ?? null,
        checkoutId: (result as any).checkoutId ?? null,
        customerId: (result as any).customerId ?? null,
        storeId: (result as any).storeId ?? null,
        amountMinor: (result as any).amountMinor ?? 0,
        currency: (result as any).currency ?? 'NGN',
        method: 'gateway',
        paidAt: new Date().toISOString(),
        fallbackEmail: meta?.customer?.email ?? null,
      });
    } else {
      console.warn(
        'finalizeGatewayPaymentForOrder: alreadyProcessed=true — customer email skipped (idempotency short-circuit)',
      );
    }

    return result;
  }

  async listPendingOrderPaymentsForReview(companyId: string) {
    return this.db
      .select({
        paymentId: payments.id,
        orderId: payments.orderId,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
        method: payments.method,
        status: payments.status,
        reference: payments.reference,
        createdAt: payments.createdAt,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
      })
      .from(payments)
      .innerJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.method, 'bank_transfer'),
          eq(payments.status, 'pending'),
        ),
      )
      .execute();
  }

  async getPendingOrderPaymentById(companyId: string, paymentId: string) {
    const [row] = await this.db
      .select({
        paymentId: payments.id,
        orderId: payments.orderId,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
        method: payments.method,
        status: payments.status,
        reference: payments.reference,
        createdAt: payments.createdAt,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
      })
      .from(payments)
      .innerJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();

    if (!row) {
      throw new NotFoundException('Payment not found');
    }

    return row;
  }

  async getPaymentEvidence(companyId: string, paymentId: string) {
    return this.db
      .select()
      .from(paymentFiles)
      .where(
        and(
          eq(paymentFiles.companyId, companyId),
          eq(paymentFiles.paymentId, paymentId),
        ),
      )
      .execute();
  }

  /**
   * Storefront/Admin: presign an evidence upload (client uploads to S3).
   * - Validates payment exists & belongs to company.
   * - Optionally enforce bank_transfer + pending for storefront usage.
   */
  async presignPaymentEvidenceUpload(params: {
    companyId: string;
    paymentId: string;
    fileName: string;
    mimeType: string;
    expiresInSeconds?: number;
    publicRead?: boolean;
    // if true, only allow pending bank transfer to upload evidence
    requirePendingBankTransfer?: boolean;
  }) {
    const {
      companyId,
      paymentId,
      fileName,
      mimeType,
      expiresInSeconds = 300,
      publicRead = true,
      requirePendingBankTransfer = false,
    } = params;

    if (!companyId) throw new BadRequestException('companyId is required');
    if (!paymentId) throw new BadRequestException('paymentId is required');
    if (!fileName) throw new BadRequestException('fileName is required');

    const mt = (mimeType || 'application/octet-stream').trim();
    assertEvidenceMime(mt);

    // Ensure payment exists + belongs to company
    const [p] = await this.db
      .select({
        id: payments.id,
        method: payments.method,
        status: payments.status,
      })
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();

    if (!p) throw new NotFoundException('Payment not found');

    if (requirePendingBankTransfer) {
      if (p.method !== 'bank_transfer') {
        throw new BadRequestException('Payment is not a bank transfer');
      }
      if (p.status !== 'pending') {
        throw new BadRequestException(
          'Evidence can only be uploaded for pending payments',
        );
      }
    }

    const cleanName = sanitizeFileName(fileName);
    const extFromMime = mt.includes('/')
      ? `.${mt.split('/')[1] || 'bin'}`
      : '.bin';
    const finalName = cleanName.includes('.')
      ? cleanName
      : `${cleanName}${extFromMime}`;

    const key = `companies/${companyId}/payments/${paymentId}/evidence/${defaultId()}-${finalName}`;

    const presign = await this.aws.createPresignedPutUrl({
      key,
      contentType: mt,
      expiresInSeconds,
      publicRead,
    });

    // Make sure the client knows the key to send back on finalize
    return {
      upload: {
        ...presign,
        key,
        fileName: finalName,
        mimeType: mt,
      },
    };
  }

  /**
   * Storefront/Admin: finalize evidence after client uploads.
   * - HEADs object to get size/content-type
   * - Inserts into payment_files
   */
  async finalizePaymentEvidenceUpload(params: {
    companyId: string;
    paymentId: string;
    key: string;
    url?: string | null;
    fileName?: string | null;
    mimeType?: string | null;
    note?: string | null;
    uploadedByUserId?: string | null;
    requirePendingBankTransfer?: boolean;
  }) {
    const {
      companyId,
      paymentId,
      key,
      url,
      fileName,
      mimeType,
      note,
      uploadedByUserId,
      requirePendingBankTransfer = false,
    } = params;

    if (!companyId) throw new BadRequestException('companyId is required');
    if (!paymentId) throw new BadRequestException('paymentId is required');
    if (!key?.trim()) throw new BadRequestException('key is required');

    // Ensure payment exists + belongs to company
    const [p] = await this.db
      .select({
        id: payments.id,
        method: payments.method,
        status: payments.status,
        orderId: payments.orderId,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
      })
      .from(payments)
      .where(and(eq(payments.companyId, companyId), eq(payments.id, paymentId)))
      .execute();

    if (!p) throw new NotFoundException('Payment not found');

    if (requirePendingBankTransfer) {
      if (p.method !== 'bank_transfer') {
        throw new BadRequestException('Payment is not a bank transfer');
      }
      if (p.status !== 'pending') {
        throw new BadRequestException(
          'Evidence can only be uploaded for pending payments',
        );
      }
    }

    // HEAD to verify object exists + derive metadata
    let head: { contentType?: string | null; contentLength?: number | null };
    try {
      head = await this.aws.headObject(key);
    } catch {
      throw new BadRequestException('Uploaded object not found in storage');
    }

    const finalMime =
      (mimeType ?? head.contentType ?? 'application/octet-stream').trim() ||
      'application/octet-stream';

    assertEvidenceMime(finalMime);

    const sizeBytes =
      typeof head.contentLength === 'number' ? head.contentLength : null;

    const safeName = sanitizeFileName(
      fileName ?? key.split('/').pop() ?? 'evidence',
    );

    const finalUrl = url?.trim() || this.aws.publicUrlForKey(key);

    const [row] = await this.db
      .insert(paymentFiles)
      .values({
        companyId,
        paymentId,
        url: finalUrl,
        fileName: safeName,
        mimeType: finalMime,
        sizeBytes: sizeBytes as any, // if your column is sizeBytes
        uploadedByUserId: uploadedByUserId ?? null,
        note: note ?? null,
      } as any)
      .returning()
      .execute();

    // ✅ Merchants weren't told when proof came in — they only found out by
    // remembering to check the pending-review queue. Email whoever confirms
    // payments so evidence gets reviewed instead of sitting unnoticed.
    if (p.method === 'bank_transfer' && p.status === 'pending' && p.orderId) {
      void this.sendEvidenceUploadedMerchantEmail(companyId, {
        orderId: p.orderId,
        amountMinor: p.amountMinor ?? 0,
        currency: p.currency ?? 'NGN',
        fileName: safeName,
      });
    }

    return row;
  }

  private async sendEvidenceUploadedMerchantEmail(
    companyId: string,
    input: {
      orderId: string;
      amountMinor: number;
      currency: string;
      fileName: string;
    },
  ) {
    try {
      const [order] = await this.db
        .select({
          orderNumber: orders.orderNumber,
          storeId: orders.storeId,
        })
        .from(orders)
        .where(
          and(eq(orders.companyId, companyId), eq(orders.id, input.orderId)),
        )
        .execute();
      if (!order) return;

      const store = await this.getStore(companyId, order.storeId);
      // The store's email and everyone on its list who wants order emails.
      const recipients = await this.notificationPrefs.storeEmailRecipients(
        order.storeId,
        'orders',
      );

      for (const toEmail of recipients) {
        await this.evidenceUploadedEmail.sendEvidenceUploadedEmail({
          toEmail,
          orderId: input.orderId,
          orderNumber: order.orderNumber ?? input.orderId,
          amount: input.amountMinor / 100,
          currency: input.currency,
          fileName: input.fileName,
          storeName: store?.name,
        });
      }
    } catch (error) {
      console.error(
        'Failed to send bank transfer evidence uploaded email:',
        error,
      );
    }
  }

  // ── Direct order payment (no invoice) ────────────────────────────────────────
  // Used for Free/Starter/Growth/Pro plans where orders don't auto-create invoices.
  async recordOrderPayment(
    dto: RecordOrderPaymentInput,
    companyId: string,
    userId: string,
    // skipNotification: for callers that send their own, richer one (POS).
    ctx?: { tx?: any; skipNotification?: boolean },
  ) {
    const run = async (tx: any) => {
      // Before the status check below, so a payment recorded against an
      // order whose hold expired is accepted instead of "not awaiting
      // payment". Sent at the end, alongside this method's own notice.
      const notifyShortfall = await this.reinstateIfHoldExpiredInTx(
        tx,
        companyId,
        dto.orderId,
      );

      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, dto.orderId), eq(orders.companyId, companyId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');

      const allowedStatuses = ['pending_payment', 'pending_whatsapp', 'draft'];
      if (!allowedStatuses.includes((order as any).status)) {
        throw new BadRequestException('Order is not awaiting payment');
      }

      const currency = dto.currency.toUpperCase();

      const requestedMinor = Math.round(Number(dto.amount) * 100);
      if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) {
        throw new BadRequestException('Amount must be > 0');
      }

      // Sum already-recorded payments for this order
      const [{ alreadyPaid }] = await tx
        .select({
          alreadyPaid: sql<number>`COALESCE(SUM(${payments.amountMinor}), 0)`,
        })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, dto.orderId),
            eq(payments.companyId, companyId),
            eq(payments.status, 'succeeded'),
          ),
        )
        .execute();

      // Money since moved to the customer's store credit (an item dropped,
      // a payment for too much) no longer counts toward the order.
      const alreadyPaidMinor =
        Number(alreadyPaid ?? 0) -
        (await this.storeCredit.movedOffOrderInTx(tx, companyId, dto.orderId));
      // Fall back to total * 100 for orders where totalMinor was never populated
      const orderTotalMinor =
        Number((order as any).totalMinor) ||
        Math.round(Number((order as any).total ?? 0) * 100);
      const remainingMinor = Math.max(orderTotalMinor - alreadyPaidMinor, 0);

      if (orderTotalMinor <= 0) {
        throw new BadRequestException(
          'Order total is 0 — add items before recording payment',
        );
      }
      if (remainingMinor <= 0) {
        throw new BadRequestException('Order is already fully paid');
      }
      const creditCustomerId: string | null = (order as any).customerId ?? null;
      const { appliedMinor, extraMinor } = this.planStoreCredit({
        method: dto.method,
        requestedMinor,
        remainingMinor,
        customerId: creditCustomerId,
        creditExtra: dto.creditExtra,
        exceedsMessage: `Amount exceeds remaining balance of ${(remainingMinor / 100).toFixed(2)} ${currency}`,
      });

      const bankAccountId = await resolveReceivedInto(tx, {
        companyId,
        storeId: order.storeId ?? null,
        method: dto.method,
        bankAccountId: dto.bankAccountId,
      });

      const [p] = await tx
        .insert(payments)
        .values({
          companyId,
          orderId: dto.orderId,
          invoiceId: null,
          // As recordInvoicePayment: store-scoped payment lists and the
          // receipt email need it.
          storeId: order.storeId ?? null,
          method: dto.method,
          bankAccountId,
          status: 'succeeded',
          currency,
          amountMinor: requestedMinor,
          reference: dto.reference ?? null,
          meta: dto.note ? { note: dto.note } : null,
          receivedAt: new Date(),
          confirmedAt: new Date(),
          createdByUserId: userId,
          confirmedByUserId: userId,
        } as any)
        .returning({ id: payments.id })
        .execute();

      const receipt = await this.createReceiptForPaymentTx(tx, {
        companyId,
        paymentId: p.id,
        invoiceId: null,
        orderId: dto.orderId,
        orderNumber: (order as any).orderNumber ?? null,
        currency,
        amountMinor: requestedMinor,
        method: dto.method,
        reference: dto.reference ?? null,
        createdByUserId: userId,
      });

      const creditEntryId = await this.applyStoreCreditInTx(tx, {
        companyId,
        customerId: creditCustomerId,
        method: dto.method,
        paymentId: p.id,
        orderId: dto.orderId,
        currency,
        appliedMinor,
        extraMinor,
        userId,
      });

      const newPaidMinor = alreadyPaidMinor + appliedMinor;
      const fullyPaid = newPaidMinor >= orderTotalMinor;

      if (fullyPaid) {
        await tx
          .update(orders)
          .set({ status: 'paid', paidAt: new Date(), updatedAt: new Date() })
          .where(
            and(eq(orders.id, dto.orderId), eq(orders.companyId, companyId)),
          )
          .execute();

        // Credit loyalty points (fire-and-forget, non-fatal)
        this.loyalty
          .creditForOrder(
            companyId,
            (order as any).customerId ?? null,
            dto.orderId,
            Number((order as any).total ?? 0),
          )
          .catch(() => null);
      }
      const leftDraft =
        !fullyPaid &&
        (await this.partPaidOutOfDraftInTx(tx, companyId, dto.orderId));

      await tx.insert(orderEvents).values({
        companyId,
        orderId: dto.orderId,
        type: 'payment_recorded',
        fromStatus: (order as any).status ?? null,
        toStatus: fullyPaid
          ? 'paid'
          : leftDraft
            ? 'pending_payment'
            : ((order as any).status ?? null),
        actorUserId: userId,
        message: `Recorded ${paymentMethodInSentence(dto.method)} payment of ${(requestedMinor / 100).toFixed(2)} ${currency}${fullyPaid ? ' — order fully paid' : ''}${extraMinor > 0 ? ` — ${(extraMinor / 100).toFixed(2)} ${currency} kept as store credit` : ''}`,
      });

      // An invoice already out for this order is paid by it.
      await applyOrderPaymentsToOpenInvoiceTx(tx, {
        companyId,
        orderId: dto.orderId,
        userId,
      });

      await this.auditService.logAction({
        action: 'create',
        entity: 'order_payment',
        entityId: p.id,
        userId,
        details: fullyPaid
          ? 'Recorded payment — order fully paid'
          : 'Recorded partial payment',
        changes: {
          companyId,
          orderId: dto.orderId,
          paymentId: p.id,
          amountMinor: requestedMinor,
          fullyPaid,
        },
      });

      if (!ctx?.skipNotification) {
        await this.notifications
          .create({
            companyId,
            storeId: (order as any).storeId ?? null,
            type: 'payment_received',
            title: fullyPaid ? 'Order fully paid' : 'Payment recorded',
            body: `${(requestedMinor / 100).toFixed(2)} ${currency} recorded for order #${(order as any).orderNumber ?? dto.orderId}`,
            data: { orderId: dto.orderId },
            channel: 'both',
          })
          .catch(() => null);
      }

      notifyShortfall();

      return {
        paymentId: p.id,
        receipt,
        amountMinor: requestedMinor,
        creditedMinor: extraMinor,
        creditEntryId,
        fullyPaid,
        remainingMinor: Math.max(orderTotalMinor - newPaidMinor, 0),
      };
    };

    // Inside a caller's transaction (POS, bookings) nothing has committed
    // yet, so there is nothing to announce; those payments don't fire
    // payment.succeeded.
    if (ctx?.tx) return run(ctx.tx);

    const result = await this.db.transaction(run);
    this.events.emit('payment.succeeded', {
      companyId,
      paymentId: result.paymentId,
      orderId: dto.orderId,
      invoiceId: null,
    });
    if (result.creditEntryId) {
      void this.storeCredit.notifyIssued(companyId, result.creditEntryId);
    }
    return result;
  }
}
