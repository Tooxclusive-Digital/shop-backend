"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
const aws_service_1 = require("../../../../infrastructure/aws/aws.service");
const invoice_service_1 = require("../../invoice/invoice.service");
const id_1 = require("../../../../infrastructure/drizzle/id");
const notifications_service_1 = require("../../../notification/services/notifications.service");
const loyalty_service_1 = require("../../../loyalty/loyalty.service");
const order_payment_confirmed_service_1 = require("../../../notification/services/order-payment-confirmed.service");
const bank_transfer_evidence_uploaded_service_1 = require("../../../notification/services/bank-transfer-evidence-uploaded.service");
function sanitizeFileName(name) {
    return (name || 'upload')
        .trim()
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .slice(0, 120);
}
function assertEvidenceMime(mimeType) {
    const mt = (mimeType || '').toLowerCase();
    const isPdf = mt === 'application/pdf';
    const isImage = mt.startsWith('image/');
    if (!isPdf && !isImage) {
        throw new common_1.BadRequestException('Evidence must be a PDF or image');
    }
}
let PaymentService = class PaymentService {
    constructor(db, aws, invoiceService, notifications, loyalty, paymentConfirmedEmail, evidenceUploadedEmail) {
        this.db = db;
        this.aws = aws;
        this.invoiceService = invoiceService;
        this.notifications = notifications;
        this.loyalty = loyalty;
        this.paymentConfirmedEmail = paymentConfirmedEmail;
        this.evidenceUploadedEmail = evidenceUploadedEmail;
    }
    async resolveOrderCustomerEmail(companyId, order) {
        const checkoutId = order.checkout_id ?? null;
        if (checkoutId) {
            const [checkout] = await this.db
                .select({ email: schema_1.checkouts.email })
                .from(schema_1.checkouts)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.checkouts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.checkouts.id, checkoutId)))
                .execute();
            if (checkout?.email)
                return checkout.email;
        }
        const customerId = order.customer_id ?? null;
        if (customerId) {
            const [customer] = await this.db
                .select({ email: schema_1.customers.billingEmail })
                .from(schema_1.customers)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.customers.id, customerId)))
                .execute();
            if (customer?.email)
                return customer.email;
        }
        return null;
    }
    async getStore(companyId, storeId) {
        if (!storeId)
            return null;
        const [store] = await this.db
            .select({ name: schema_1.stores.name, storeEmail: schema_1.stores.storeEmail })
            .from(schema_1.stores)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.stores.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.stores.id, storeId)))
            .execute();
        return store ?? null;
    }
    async sendPaymentConfirmedCustomerEmail(companyId, input) {
        try {
            if (!input.orderNumber)
                return;
            const email = await this.resolveOrderCustomerEmail(companyId, {
                checkout_id: input.checkoutId ?? null,
                customer_id: input.customerId ?? null,
            });
            if (!email)
                return;
            const store = await this.getStore(companyId, input.storeId);
            await this.paymentConfirmedEmail.sendOrderPaymentConfirmedEmail({
                toEmail: email,
                orderNumber: input.orderNumber,
                amount: input.amountMinor / 100,
                currency: input.currency,
                method: input.method,
                paidAt: input.paidAt,
                storeName: store?.name,
            });
        }
        catch (error) {
            console.error('Failed to send order payment confirmed email:', error);
        }
    }
    async listPayments(companyId, filter) {
        const conditions = [(0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId)];
        if (filter.invoiceId)
            conditions.push((0, drizzle_orm_1.eq)(schema_1.payments.invoiceId, filter.invoiceId));
        if (filter.orderId)
            conditions.push((0, drizzle_orm_1.eq)(schema_1.payments.orderId, filter.orderId));
        let query = this.db
            .select({
            id: schema_1.payments.id,
            companyId: schema_1.payments.companyId,
            orderId: schema_1.payments.orderId,
            invoiceId: schema_1.payments.invoiceId,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
            currency: schema_1.payments.currency,
            amountMinor: schema_1.payments.amountMinor,
            reference: schema_1.payments.reference,
            provider: schema_1.payments.provider,
            providerRef: schema_1.payments.providerRef,
            providerEventId: schema_1.payments.providerEventId,
            receivedAt: schema_1.payments.receivedAt,
            confirmedAt: schema_1.payments.confirmedAt,
            createdByUserId: schema_1.payments.createdByUserId,
            confirmedByUserId: schema_1.payments.confirmedByUserId,
            meta: schema_1.payments.meta,
            createdAt: schema_1.payments.createdAt,
            invoiceNumber: schema_1.invoices.number,
            invoiceStatus: schema_1.invoices.status,
            invoiceMeta: schema_1.invoices.meta,
            customerSnapshot: schema_1.invoices.customerSnapshot,
            supplierSnapshot: schema_1.invoices.supplierSnapshot,
            orderNumber: schema_1.orders.orderNumber,
            orderStatus: schema_1.orders.status,
        })
            .from(schema_1.payments)
            .leftJoin(schema_1.invoices, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.id, schema_1.payments.invoiceId), (0, drizzle_orm_1.eq)(schema_1.invoices.companyId, schema_1.payments.companyId)));
        if (filter.storeId) {
            query = query
                .innerJoin(schema_1.orders, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, schema_1.payments.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, schema_1.payments.companyId)))
                .where((0, drizzle_orm_1.and)(...conditions, (0, drizzle_orm_1.eq)(schema_1.orders.storeId, filter.storeId)));
        }
        else {
            query = query
                .leftJoin(schema_1.orders, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, schema_1.payments.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, schema_1.payments.companyId)))
                .where((0, drizzle_orm_1.and)(...conditions));
        }
        query = query.orderBy((0, drizzle_orm_1.desc)(schema_1.payments.createdAt));
        if (filter.limit)
            query = query.limit(filter.limit);
        if (filter.offset)
            query = query.offset(filter.offset);
        return query.execute();
    }
    async recordInvoicePayment(dto, companyId, userId) {
        const result = await this.db.transaction(async (tx) => {
            const [inv] = await tx
                .select()
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.id, dto.invoiceId)))
                .execute();
            if (!inv)
                throw new common_1.NotFoundException('Invoice not found');
            if (inv.status === 'void')
                throw new common_1.BadRequestException('Cannot pay a void invoice');
            const currency = dto.currency.toUpperCase();
            if (inv.currency !== currency)
                throw new common_1.BadRequestException('Currency mismatch');
            if (inv.status === 'draft')
                throw new common_1.BadRequestException('Issue invoice before recording payment');
            const requestedMinor = Math.round(Number(dto.amount) * 100);
            if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) {
                throw new common_1.BadRequestException('Amount must be > 0');
            }
            const totalMinor = Number(inv.totalMinor ?? 0);
            const alreadyPaid = Number(inv.paidMinor ?? 0);
            const invoiceRemaining = Math.max(totalMinor - alreadyPaid, 0);
            if (invoiceRemaining <= 0)
                throw new common_1.BadRequestException('Invoice already fully paid');
            if (requestedMinor > invoiceRemaining) {
                throw new common_1.BadRequestException(`Amount exceeds invoice balance (${invoiceRemaining}).`);
            }
            const [p] = await tx
                .insert(schema_1.payments)
                .values({
                companyId,
                orderId: inv.orderId ?? null,
                invoiceId: dto.invoiceId,
                method: dto.method,
                status: 'succeeded',
                currency,
                amountMinor: requestedMinor,
                reference: dto.reference ?? null,
                meta: dto.meta ?? null,
                receivedAt: new Date(),
                confirmedAt: new Date(),
                createdByUserId: userId,
                confirmedByUserId: userId,
            })
                .returning({ id: schema_1.payments.id })
                .execute();
            let orderNumber = null;
            if (inv.orderId) {
                const [ord] = await tx
                    .select({ orderNumber: schema_1.orders.orderNumber })
                    .from(schema_1.orders)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, inv.orderId)))
                    .execute();
                orderNumber = ord?.orderNumber ?? null;
            }
            const receipt = await this.createReceiptForPaymentTx(tx, {
                companyId,
                paymentId: p.id,
                invoiceId: dto.invoiceId,
                orderId: inv.orderId ?? null,
                invoiceNumber: inv.number ?? null,
                orderNumber,
                currency,
                amountMinor: requestedMinor,
                method: dto.method,
                reference: dto.reference ?? null,
                customerSnapshot: inv.customerSnapshot ?? null,
                storeSnapshot: inv.supplierSnapshot ?? null,
                meta: dto.meta ?? null,
                createdByUserId: userId,
            });
            let evidenceRow = null;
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
            await tx.insert(schema_1.paymentAllocations).values({
                companyId,
                paymentId: p.id,
                invoiceId: dto.invoiceId,
                status: 'applied',
                amountMinor: requestedMinor,
                createdByUserId: userId,
            });
            const newPaid = alreadyPaid + requestedMinor;
            const newBalance = Math.max(totalMinor - newPaid, 0);
            const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';
            if (newBalance === 0 && inv.orderId) {
                await tx.execute((0, drizzle_orm_1.sql) `
          UPDATE orders
          SET paid_at = COALESCE(paid_at, NOW()),
              updated_at = NOW(),
              status = CASE
                WHEN status IN ('fulfilled', 'dispatched', 'completed', 'cancelled')
                THEN status
                ELSE 'paid'
              END
          WHERE id = ${inv.orderId}
            AND company_id = ${companyId}
        `);
            }
            await tx
                .update(schema_1.invoices)
                .set({
                paidMinor: newPaid,
                balanceMinor: newBalance,
                status: newStatus,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.id, dto.invoiceId)))
                .execute();
            const [finalInvoice] = await tx
                .select()
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.id, dto.invoiceId)))
                .execute();
            return {
                invoice: finalInvoice,
                paymentId: p.id,
                receipt,
                receiptId: receipt.id,
                appliedMinor: requestedMinor,
                evidence: evidenceRow,
            };
        });
        this.notifications
            .create({
            companyId,
            type: 'payment_received',
            title: 'Payment received',
            body: `${result.receipt?.orderNumber
                ? `Order #${result.receipt.orderNumber}`
                : result.receipt?.invoiceNumber
                    ? `Invoice ${result.receipt.invoiceNumber}`
                    : 'Payment'} — ${dto.currency} ${dto.amount.toLocaleString()}`,
            data: {
                invoiceId: dto.invoiceId,
                paymentId: result.paymentId,
                amountMinor: result.appliedMinor,
                orderNumber: result.receipt?.orderNumber ?? null,
                invoiceNumber: result.receipt?.invoiceNumber ?? null,
            },
            channel: 'in_app',
        })
            .catch(console.error);
        return result;
    }
    async handlePaystackSuccess(dto, companyId, userId) {
        return this.db.transaction(async (tx) => {
            const provider = 'paystack';
            const providerRef = dto.providerRef;
            if (!providerRef)
                throw new common_1.BadRequestException('providerRef is required');
            const [existingEvent] = await tx
                .select()
                .from(schema_1.paymentProviderEvents)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentProviderEvents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentProviderEvents.provider, provider), (0, drizzle_orm_1.eq)(schema_1.paymentProviderEvents.providerRef, providerRef)))
                .execute();
            if (existingEvent?.paymentId) {
                return { paymentId: existingEvent.paymentId, alreadyProcessed: true };
            }
            const [evt] = existingEvent
                ? [existingEvent]
                : await tx
                    .insert(schema_1.paymentProviderEvents)
                    .values({
                    companyId,
                    provider,
                    providerRef,
                    providerEventId: dto.providerEventId ?? null,
                    payload: dto.meta ?? null,
                })
                    .returning()
                    .execute();
            const inv = await this.invoiceService.createDraftFromOrder({
                orderId: dto.orderId,
                storeId: dto.storeId ?? null,
                currency: dto.currency,
                type: 'invoice',
            }, companyId, { tx });
            const issued = await this.invoiceService.issueInvoice(inv.id, { storeId: inv.storeId ?? null }, companyId, userId, { tx });
            const amountMinor = Math.trunc(Number(dto.amountMinor));
            if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                throw new common_1.BadRequestException('Invalid amountMinor');
            }
            const [p] = await tx
                .insert(schema_1.payments)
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
            })
                .returning({ id: schema_1.payments.id })
                .execute();
            const [issuedInv] = await tx
                .select({
                id: schema_1.invoices.id,
                number: schema_1.invoices.number,
                orderId: schema_1.invoices.orderId,
            })
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.id, issued.id)))
                .execute();
            let orderNumber = null;
            if (issuedInv?.orderId) {
                const [ord] = await tx
                    .select({ orderNumber: schema_1.orders.orderNumber })
                    .from(schema_1.orders)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, issuedInv.orderId)))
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
                .update(schema_1.paymentProviderEvents)
                .set({ paymentId: p.id })
                .where((0, drizzle_orm_1.eq)(schema_1.paymentProviderEvents.id, evt.id))
                .execute();
            await this.allocatePaymentToInvoiceTx(tx, {
                companyId,
                invoiceId: issued.id,
                paymentId: p.id,
                amountMinor,
                createdByUserId: userId,
            });
            const [finalInvoice] = await tx
                .select()
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.id, issued.id)))
                .execute();
            return {
                invoice: finalInvoice,
                paymentId: p.id,
                receipt,
                alreadyProcessed: false,
            };
        });
    }
    async uploadPaymentEvidenceTx(tx, args) {
        const m = (args.dataUrl ?? '').match(/^data:([^;]+);base64,(.+)$/);
        if (!m)
            throw new common_1.BadRequestException('Invalid evidenceDataUrl');
        const mimeType = m[1];
        const base64 = m[2];
        const buffer = Buffer.from(base64, 'base64');
        const isPdf = mimeType === 'application/pdf';
        const isImage = mimeType.startsWith('image/');
        if (!isPdf && !isImage) {
            throw new common_1.BadRequestException('Evidence must be a PDF or image');
        }
        const ext = mimeType === 'application/pdf'
            ? 'pdf'
            : mimeType === 'image/png'
                ? 'png'
                : mimeType === 'image/webp'
                    ? 'webp'
                    : mimeType === 'image/jpeg'
                        ? 'jpg'
                        : 'bin';
        const safeName = (args.fileName?.trim() || `evidence-${Date.now()}.${ext}`).replace(/[^\w.\-() ]+/g, '_');
        const key = `companies/${args.companyId}/payments/${args.paymentId}/evidence/${safeName}`;
        const { url } = await this.aws.uploadPublicObject({
            key,
            body: buffer,
            contentType: mimeType,
        });
        const [row] = await tx
            .insert(schema_1.paymentFiles)
            .values({
            companyId: args.companyId,
            paymentId: args.paymentId,
            url,
            fileName: safeName,
            mimeType,
            sizeBytes: buffer.length,
            uploadedByUserId: args.userId,
            note: args.note ?? null,
        })
            .returning()
            .execute();
        return row;
    }
    async allocatePaymentToInvoiceTx(tx, dto) {
        const [inv] = await tx.execute((0, drizzle_orm_1.sql) `
        SELECT * FROM invoices
        WHERE id = ${dto.invoiceId} AND company_id = ${dto.companyId}
        FOR UPDATE
      `);
        if (!inv)
            throw new common_1.NotFoundException('Invoice not found');
        if (inv.status === 'void')
            throw new common_1.BadRequestException('Cannot pay a void invoice');
        const totalMinor = Number(inv.total_minor ?? 0);
        const alreadyPaid = Number(inv.paid_minor ?? 0);
        const invoiceRemaining = Math.max(totalMinor - alreadyPaid, 0);
        const requested = Math.max(0, Math.trunc(dto.amountMinor));
        if (requested <= 0)
            throw new common_1.BadRequestException('Amount must be > 0');
        if (invoiceRemaining <= 0)
            return;
        const applied = Math.min(requested, invoiceRemaining);
        if (applied <= 0)
            return;
        await tx.insert(schema_1.paymentAllocations).values({
            companyId: dto.companyId,
            paymentId: dto.paymentId,
            invoiceId: dto.invoiceId,
            status: 'applied',
            amountMinor: applied,
            createdByUserId: dto.createdByUserId,
        });
        const newPaid = alreadyPaid + applied;
        const newBalance = Math.max(totalMinor - newPaid, 0);
        const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';
        if (newBalance === 0 && (inv.order_id ?? inv.orderId)) {
            await tx.execute((0, drizzle_orm_1.sql) `
      UPDATE orders
      SET paid_at = COALESCE(paid_at, NOW()),
          updated_at = NOW(),
          status = CASE
            WHEN status IN ('fulfilled', 'dispatched', 'completed', 'cancelled')
            THEN status
            ELSE 'paid'
          END
      WHERE id = ${inv.order_id ?? inv.orderId}
        AND company_id = ${dto.companyId}
    `);
        }
        await tx
            .update(schema_1.invoices)
            .set({
            paidMinor: newPaid,
            balanceMinor: newBalance,
            status: newStatus,
            updatedAt: new Date(),
        })
            .where((0, drizzle_orm_1.eq)(schema_1.invoices.id, dto.invoiceId))
            .execute();
    }
    formatReceiptNumber(seq) {
        return `RCT-${String(seq).padStart(6, '0')}`;
    }
    async nextReceiptSequenceTx(tx, companyId) {
        const result = await tx.execute((0, drizzle_orm_1.sql) `
      SELECT *
      FROM receipt_counters
      WHERE company_id = ${companyId}
      FOR UPDATE
    `);
        const row = result?.rows?.[0] ?? null;
        if (!row) {
            await tx.insert(schema_1.receiptCounters).values({
                companyId,
                nextNumber: 2,
                updatedAt: new Date(),
            });
            return 1;
        }
        const currentNext = Number(row.next_number ?? 1);
        const seq = currentNext;
        await tx
            .update(schema_1.receiptCounters)
            .set({
            nextNumber: seq + 1,
            updatedAt: new Date(),
        })
            .where((0, drizzle_orm_1.eq)(schema_1.receiptCounters.companyId, companyId))
            .execute();
        return seq;
    }
    async createReceiptForPaymentTx(tx, args) {
        const [existing] = await tx
            .select()
            .from(schema_1.paymentReceipts)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentReceipts.companyId, args.companyId), (0, drizzle_orm_1.eq)(schema_1.paymentReceipts.paymentId, args.paymentId)))
            .execute();
        if (existing)
            return existing;
        const seq = await this.nextReceiptSequenceTx(tx, args.companyId);
        const receiptNumber = this.formatReceiptNumber(seq);
        const [row] = await tx
            .insert(schema_1.paymentReceipts)
            .values({
            companyId: args.companyId,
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
        })
            .returning()
            .execute();
        return row;
    }
    async finalizePendingBankTransferPayment(dto, companyId, userId) {
        const result = await this.db.transaction(async (tx) => {
            const payRes = await tx.execute((0, drizzle_orm_1.sql) `
      SELECT * FROM payments
      WHERE id = ${dto.paymentId} AND company_id = ${companyId}
      FOR UPDATE
    `);
            const p = payRes?.rows?.[0] ?? null;
            if (!p)
                throw new common_1.NotFoundException('Payment not found');
            if (p.status === 'succeeded') {
                const [existingReceipt] = await tx
                    .select()
                    .from(schema_1.paymentReceipts)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentReceipts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentReceipts.paymentId, p.id)))
                    .execute();
                return {
                    paymentId: p.id,
                    receipt: existingReceipt ?? null,
                    alreadyConfirmed: true,
                };
            }
            if (p.method !== 'bank_transfer') {
                throw new common_1.BadRequestException('Payment is not a bank transfer');
            }
            if (p.status !== 'pending') {
                throw new common_1.BadRequestException(`Payment must be pending (got ${p.status})`);
            }
            const invoiceId = p.invoice_id ?? null;
            if (!invoiceId) {
                throw new common_1.BadRequestException('Payment is missing invoiceId');
            }
            const invRes = await tx.execute((0, drizzle_orm_1.sql) `
      SELECT * FROM invoices
      WHERE id = ${invoiceId} AND company_id = ${companyId}
      FOR UPDATE
    `);
            const inv = invRes?.rows?.[0] ?? null;
            if (!inv)
                throw new common_1.NotFoundException('Invoice not found');
            if (inv.status === 'void') {
                throw new common_1.BadRequestException('Cannot confirm payment for a void invoice');
            }
            if (inv.status === 'draft') {
                const issued = await this.invoiceService.issueInvoice(inv.id, { storeId: inv.store_id ?? null }, companyId, userId, { tx });
                inv.number = issued.number;
                inv.status = issued.status;
            }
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
            const paymentAmountMinor = Math.trunc(Number(p.amount_minor ?? 0));
            if (!Number.isFinite(paymentAmountMinor) || paymentAmountMinor <= 0) {
                throw new common_1.BadRequestException('Payment amountMinor is invalid');
            }
            const appliedMinor = dto.amountMinorOverride !== undefined &&
                dto.amountMinorOverride !== null
                ? Math.trunc(Number(dto.amountMinorOverride))
                : paymentAmountMinor;
            if (!Number.isFinite(appliedMinor) || appliedMinor <= 0) {
                throw new common_1.BadRequestException('amountMinorOverride is invalid');
            }
            if (appliedMinor > paymentAmountMinor) {
                throw new common_1.BadRequestException('amountMinorOverride cannot exceed payment amount');
            }
            await tx
                .update(schema_1.payments)
                .set({
                status: 'succeeded',
                reference: dto.reference !== undefined ? dto.reference : (p.reference ?? null),
                receivedAt: new Date(),
                confirmedAt: new Date(),
                confirmedByUserId: userId,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.eq)(schema_1.payments.id, p.id))
                .execute();
            await this.allocatePaymentToInvoiceTx(tx, {
                companyId,
                invoiceId: inv.id,
                paymentId: p.id,
                amountMinor: appliedMinor,
                createdByUserId: userId,
            });
            let orderNumber = null;
            const orderId = inv.order_id ?? null;
            if (orderId) {
                const [ord] = await tx
                    .select({ orderNumber: schema_1.orders.orderNumber })
                    .from(schema_1.orders)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                    .execute();
                orderNumber = ord?.orderNumber ?? null;
            }
            const receipt = await this.createReceiptForPaymentTx(tx, {
                companyId,
                paymentId: p.id,
                invoiceId: inv.id,
                orderId,
                invoiceNumber: inv.number ?? null,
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
            };
        });
        if (!result.alreadyConfirmed) {
            this.notifications
                .create({
                companyId,
                type: 'payment_received',
                title: 'Bank transfer confirmed',
                body: `${result.receipt?.orderNumber
                    ? `Order #${result.receipt.orderNumber}`
                    : result.receipt?.invoiceNumber
                        ? `Invoice ${result.receipt.invoiceNumber}`
                        : 'Payment'} — bank transfer confirmed`,
                data: {
                    paymentId: result.paymentId,
                    receiptId: result.receiptId,
                    orderNumber: result.receipt?.orderNumber ?? null,
                    invoiceNumber: result.receipt?.invoiceNumber ?? null,
                },
                channel: 'in_app',
            })
                .catch(console.error);
        }
        return result;
    }
    async finalizePendingOrderBankTransferPayment(dto, companyId, userId) {
        const result = await this.db.transaction(async (tx) => {
            const payRes = await tx.execute((0, drizzle_orm_1.sql) `
      SELECT * FROM payments
      WHERE id = ${dto.paymentId} AND company_id = ${companyId}
      FOR UPDATE
    `);
            const p = payRes?.rows?.[0] ?? null;
            if (!p)
                throw new common_1.NotFoundException('Payment not found');
            if (p.method !== 'bank_transfer') {
                throw new common_1.BadRequestException('Payment is not a bank transfer');
            }
            if (p.status === 'succeeded') {
                const [existingReceipt] = await tx
                    .select()
                    .from(schema_1.paymentReceipts)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentReceipts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentReceipts.paymentId, p.id)))
                    .execute();
                return {
                    paymentId: p.id,
                    receipt: existingReceipt ?? null,
                    alreadyConfirmed: true,
                };
            }
            if (p.status !== 'pending') {
                throw new common_1.BadRequestException(`Payment must be pending (got ${p.status})`);
            }
            if (!p.order_id) {
                throw new common_1.BadRequestException('Payment is not linked to an order');
            }
            const orderRes = await tx.execute((0, drizzle_orm_1.sql) `
      SELECT * FROM orders
      WHERE id = ${p.order_id} AND company_id = ${companyId}
      FOR UPDATE
    `);
            const order = orderRes?.rows?.[0] ?? null;
            if (!order)
                throw new common_1.NotFoundException('Order not found');
            if (dto.evidenceRequired) {
                const [file] = await tx
                    .select({ id: schema_1.paymentFiles.id })
                    .from(schema_1.paymentFiles)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentFiles.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentFiles.paymentId, p.id)))
                    .execute();
                if (!file) {
                    throw new common_1.BadRequestException('No payment proof uploaded');
                }
            }
            await tx
                .update(schema_1.payments)
                .set({
                status: 'succeeded',
                reference: dto.reference !== undefined ? dto.reference : (p.reference ?? null),
                receivedAt: new Date(),
                confirmedAt: new Date(),
                confirmedByUserId: userId,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.eq)(schema_1.payments.id, p.id))
                .execute();
            await tx
                .update(schema_1.orders)
                .set({
                status: 'paid',
                paidAt: new Date(),
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, order.id)))
                .execute();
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
        if (!result.alreadyConfirmed) {
            this.notifications
                .create({
                companyId,
                type: 'payment_received',
                title: 'Bank transfer confirmed',
                body: `Order #${result.receipt?.orderNumber ?? ''} — bank transfer confirmed`,
                data: {
                    paymentId: result.paymentId,
                    receiptId: result.receiptId,
                    orderId: result.receipt?.orderId ?? null,
                    orderNumber: result.receipt?.orderNumber ?? null,
                },
                channel: 'in_app',
            })
                .catch(console.error);
            void this.sendPaymentConfirmedCustomerEmail(companyId, {
                orderNumber: result.receipt?.orderNumber ?? null,
                checkoutId: result.checkoutId ?? null,
                customerId: result.customerId ?? null,
                storeId: result.storeId ?? null,
                amountMinor: result.amountMinor ?? 0,
                currency: result.currency ?? 'NGN',
                method: 'bank_transfer',
                paidAt: new Date().toISOString(),
            });
        }
        return result;
    }
    async finalizeGatewayPaymentForOrder(params) {
        const { companyId, storeId, orderId, provider, providerRef, providerEventId = null, amountMinor, currency, paidAt = null, meta = null, confirmedByUserId = null, } = params;
        const result = await this.db.transaction(async (tx) => {
            if (!orderId)
                throw new common_1.BadRequestException('orderId is required');
            if (!provider)
                throw new common_1.BadRequestException('provider is required');
            if (!providerRef)
                throw new common_1.BadRequestException('providerRef is required');
            const normalizedAmountMinor = Math.trunc(Number(amountMinor));
            if (!Number.isFinite(normalizedAmountMinor) ||
                normalizedAmountMinor <= 0) {
                throw new common_1.BadRequestException('amountMinor must be greater than 0');
            }
            const orderRes = await tx.execute((0, drizzle_orm_1.sql) `
        SELECT * FROM orders
        WHERE id = ${orderId} AND company_id = ${companyId}
        FOR UPDATE
      `);
            const order = orderRes?.rows?.[0] ?? null;
            if (!order)
                throw new common_1.NotFoundException('Order not found');
            const paymentRes = await tx.execute((0, drizzle_orm_1.sql) `
        SELECT * FROM payments
        WHERE order_id = ${orderId} AND company_id = ${companyId}
        LIMIT 1
        FOR UPDATE
      `);
            const payment = paymentRes?.rows?.[0] ?? null;
            if (!payment) {
                throw new common_1.NotFoundException('Payment record not found for order');
            }
            if (payment.status === 'succeeded' &&
                payment.provider === provider &&
                payment.provider_ref === providerRef) {
                const [existingReceipt] = await tx
                    .select()
                    .from(schema_1.paymentReceipts)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentReceipts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentReceipts.paymentId, payment.id)))
                    .execute();
                return {
                    paymentId: payment.id,
                    receipt: existingReceipt ?? null,
                    alreadyProcessed: true,
                };
            }
            const [existingByProviderRef] = await tx
                .select({
                id: schema_1.payments.id,
                orderId: schema_1.payments.orderId,
                status: schema_1.payments.status,
            })
                .from(schema_1.payments)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.provider, provider), (0, drizzle_orm_1.eq)(schema_1.payments.providerRef, providerRef)))
                .execute();
            if (existingByProviderRef && existingByProviderRef.id !== payment.id) {
                return {
                    paymentId: existingByProviderRef.id,
                    receipt: null,
                    alreadyProcessed: true,
                };
            }
            const paidDate = paidAt ? new Date(paidAt) : new Date();
            await tx
                .update(schema_1.payments)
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
                meta: {
                    ...(payment.meta ?? {}),
                    ...(meta ?? {}),
                },
            })
                .where((0, drizzle_orm_1.eq)(schema_1.payments.id, payment.id))
                .execute();
            await tx
                .update(schema_1.orders)
                .set({
                status: 'paid',
                paidAt: paidDate,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .execute();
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
                receipt,
                receiptId: receipt.id,
                alreadyProcessed: false,
                checkoutId: order.checkout_id ?? null,
                customerId: order.customer_id ?? null,
                storeId: storeId ?? order.store_id ?? null,
                amountMinor: normalizedAmountMinor,
                currency,
            };
        });
        if (!result.alreadyProcessed) {
            void this.sendPaymentConfirmedCustomerEmail(companyId, {
                orderNumber: result.receipt?.orderNumber ?? null,
                checkoutId: result.checkoutId ?? null,
                customerId: result.customerId ?? null,
                storeId: result.storeId ?? null,
                amountMinor: result.amountMinor ?? 0,
                currency: result.currency ?? 'NGN',
                method: 'gateway',
                paidAt: new Date().toISOString(),
            });
        }
        return result;
    }
    async listPendingOrderPaymentsForReview(companyId) {
        return this.db
            .select({
            paymentId: schema_1.payments.id,
            orderId: schema_1.payments.orderId,
            amountMinor: schema_1.payments.amountMinor,
            currency: schema_1.payments.currency,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
            reference: schema_1.payments.reference,
            createdAt: schema_1.payments.createdAt,
            orderNumber: schema_1.orders.orderNumber,
            orderStatus: schema_1.orders.status,
        })
            .from(schema_1.payments)
            .innerJoin(schema_1.orders, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, schema_1.payments.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, schema_1.payments.companyId)))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.method, 'bank_transfer'), (0, drizzle_orm_1.eq)(schema_1.payments.status, 'pending')))
            .execute();
    }
    async getPendingOrderPaymentById(companyId, paymentId) {
        const [row] = await this.db
            .select({
            paymentId: schema_1.payments.id,
            orderId: schema_1.payments.orderId,
            amountMinor: schema_1.payments.amountMinor,
            currency: schema_1.payments.currency,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
            reference: schema_1.payments.reference,
            createdAt: schema_1.payments.createdAt,
            orderNumber: schema_1.orders.orderNumber,
            orderStatus: schema_1.orders.status,
        })
            .from(schema_1.payments)
            .innerJoin(schema_1.orders, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, schema_1.payments.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, schema_1.payments.companyId)))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.id, paymentId)))
            .execute();
        if (!row) {
            throw new common_1.NotFoundException('Payment not found');
        }
        return row;
    }
    async getPaymentEvidence(companyId, paymentId) {
        return this.db
            .select()
            .from(schema_1.paymentFiles)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentFiles.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentFiles.paymentId, paymentId)))
            .execute();
    }
    async presignPaymentEvidenceUpload(params) {
        const { companyId, paymentId, fileName, mimeType, expiresInSeconds = 300, publicRead = true, requirePendingBankTransfer = false, } = params;
        if (!companyId)
            throw new common_1.BadRequestException('companyId is required');
        if (!paymentId)
            throw new common_1.BadRequestException('paymentId is required');
        if (!fileName)
            throw new common_1.BadRequestException('fileName is required');
        const mt = (mimeType || 'application/octet-stream').trim();
        assertEvidenceMime(mt);
        const [p] = await this.db
            .select({
            id: schema_1.payments.id,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
        })
            .from(schema_1.payments)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.id, paymentId)))
            .execute();
        if (!p)
            throw new common_1.NotFoundException('Payment not found');
        if (requirePendingBankTransfer) {
            if (p.method !== 'bank_transfer') {
                throw new common_1.BadRequestException('Payment is not a bank transfer');
            }
            if (p.status !== 'pending') {
                throw new common_1.BadRequestException('Evidence can only be uploaded for pending payments');
            }
        }
        const cleanName = sanitizeFileName(fileName);
        const extFromMime = mt.includes('/')
            ? `.${mt.split('/')[1] || 'bin'}`
            : '.bin';
        const finalName = cleanName.includes('.')
            ? cleanName
            : `${cleanName}${extFromMime}`;
        const key = `companies/${companyId}/payments/${paymentId}/evidence/tmp/${(0, id_1.defaultId)()}-${finalName}`;
        const presign = await this.aws.createPresignedPutUrl({
            key,
            contentType: mt,
            expiresInSeconds,
            publicRead,
        });
        return {
            upload: {
                ...presign,
                key,
                fileName: finalName,
                mimeType: mt,
            },
        };
    }
    async finalizePaymentEvidenceUpload(params) {
        const { companyId, paymentId, key, url, fileName, mimeType, note, uploadedByUserId, requirePendingBankTransfer = false, } = params;
        if (!companyId)
            throw new common_1.BadRequestException('companyId is required');
        if (!paymentId)
            throw new common_1.BadRequestException('paymentId is required');
        if (!key?.trim())
            throw new common_1.BadRequestException('key is required');
        const [p] = await this.db
            .select({
            id: schema_1.payments.id,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
            orderId: schema_1.payments.orderId,
            amountMinor: schema_1.payments.amountMinor,
            currency: schema_1.payments.currency,
        })
            .from(schema_1.payments)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.id, paymentId)))
            .execute();
        if (!p)
            throw new common_1.NotFoundException('Payment not found');
        if (requirePendingBankTransfer) {
            if (p.method !== 'bank_transfer') {
                throw new common_1.BadRequestException('Payment is not a bank transfer');
            }
            if (p.status !== 'pending') {
                throw new common_1.BadRequestException('Evidence can only be uploaded for pending payments');
            }
        }
        let head;
        try {
            head = await this.aws.headObject(key);
        }
        catch {
            throw new common_1.BadRequestException('Uploaded object not found in storage');
        }
        const finalMime = (mimeType ?? head.contentType ?? 'application/octet-stream').trim() ||
            'application/octet-stream';
        assertEvidenceMime(finalMime);
        const sizeBytes = typeof head.contentLength === 'number' ? head.contentLength : null;
        const safeName = sanitizeFileName(fileName ?? key.split('/').pop() ?? 'evidence');
        const finalUrl = url?.trim() || this.aws.publicUrlForKey(key);
        const [row] = await this.db
            .insert(schema_1.paymentFiles)
            .values({
            companyId,
            paymentId,
            url: finalUrl,
            fileName: safeName,
            mimeType: finalMime,
            sizeBytes: sizeBytes,
            uploadedByUserId: uploadedByUserId ?? null,
            note: note ?? null,
        })
            .returning()
            .execute();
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
    async sendEvidenceUploadedMerchantEmail(companyId, input) {
        try {
            const [order] = await this.db
                .select({
                orderNumber: schema_1.orders.orderNumber,
                storeId: schema_1.orders.storeId,
            })
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, input.orderId)))
                .execute();
            if (!order)
                return;
            const store = await this.getStore(companyId, order.storeId);
            if (!store?.storeEmail)
                return;
            await this.evidenceUploadedEmail.sendEvidenceUploadedEmail({
                toEmail: store.storeEmail,
                orderId: input.orderId,
                orderNumber: order.orderNumber ?? input.orderId,
                amount: input.amountMinor / 100,
                currency: input.currency,
                fileName: input.fileName,
                storeName: store.name,
            });
        }
        catch (error) {
            console.error('Failed to send bank transfer evidence uploaded email:', error);
        }
    }
    async recordOrderPayment(dto, companyId, userId) {
        return this.db.transaction(async (tx) => {
            const [order] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, dto.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId)))
                .for('update')
                .execute();
            if (!order)
                throw new common_1.NotFoundException('Order not found');
            const allowedStatuses = ['pending_payment', 'draft'];
            if (!allowedStatuses.includes(order.status)) {
                throw new common_1.BadRequestException('Order is not awaiting payment');
            }
            const currency = dto.currency.toUpperCase();
            const requestedMinor = Math.round(Number(dto.amount) * 100);
            if (!Number.isFinite(requestedMinor) || requestedMinor <= 0) {
                throw new common_1.BadRequestException('Amount must be > 0');
            }
            const [{ alreadyPaid }] = await tx
                .select({
                alreadyPaid: (0, drizzle_orm_1.sql) `COALESCE(SUM(${schema_1.payments.amountMinor}), 0)`,
            })
                .from(schema_1.payments)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.orderId, dto.orderId), (0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.status, 'succeeded')))
                .execute();
            const alreadyPaidMinor = Number(alreadyPaid ?? 0);
            const orderTotalMinor = Number(order.totalMinor) ||
                Math.round(Number(order.total ?? 0) * 100);
            const remainingMinor = Math.max(orderTotalMinor - alreadyPaidMinor, 0);
            if (orderTotalMinor <= 0) {
                throw new common_1.BadRequestException('Order total is 0 — add items before recording payment');
            }
            if (remainingMinor <= 0) {
                throw new common_1.BadRequestException('Order is already fully paid');
            }
            if (requestedMinor > remainingMinor) {
                throw new common_1.BadRequestException(`Amount exceeds remaining balance of ${(remainingMinor / 100).toFixed(2)} ${currency}`);
            }
            const [p] = await tx
                .insert(schema_1.payments)
                .values({
                companyId,
                orderId: dto.orderId,
                invoiceId: null,
                method: dto.method,
                status: 'succeeded',
                currency,
                amountMinor: requestedMinor,
                reference: dto.reference ?? null,
                meta: dto.note ? { note: dto.note } : null,
                receivedAt: new Date(),
                confirmedAt: new Date(),
                createdByUserId: userId,
                confirmedByUserId: userId,
            })
                .returning({ id: schema_1.payments.id })
                .execute();
            await this.createReceiptForPaymentTx(tx, {
                companyId,
                paymentId: p.id,
                invoiceId: null,
                orderId: dto.orderId,
                orderNumber: order.orderNumber ?? null,
                currency,
                amountMinor: requestedMinor,
                method: dto.method,
                reference: dto.reference ?? null,
                createdByUserId: userId,
            });
            const newPaidMinor = alreadyPaidMinor + requestedMinor;
            const fullyPaid = newPaidMinor >= orderTotalMinor;
            if (fullyPaid) {
                await tx
                    .update(schema_1.orders)
                    .set({ status: 'paid', paidAt: new Date(), updatedAt: new Date() })
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, dto.orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId)))
                    .execute();
                this.loyalty
                    .creditForOrder(companyId, order.customerId ?? null, dto.orderId, Number(order.total ?? 0))
                    .catch(() => null);
            }
            await this.notifications
                .create({
                companyId,
                type: 'payment_received',
                title: fullyPaid ? 'Order fully paid' : 'Payment recorded',
                body: `${(requestedMinor / 100).toFixed(2)} ${currency} recorded for order #${order.orderNumber ?? dto.orderId}`,
                data: { orderId: dto.orderId },
                channel: 'in_app',
            })
                .catch(() => null);
            return {
                paymentId: p.id,
                amountMinor: requestedMinor,
                fullyPaid,
                remainingMinor: Math.max(orderTotalMinor - newPaidMinor, 0),
            };
        });
    }
};
exports.PaymentService = PaymentService;
exports.PaymentService = PaymentService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, aws_service_1.AwsService,
        invoice_service_1.InvoiceService,
        notifications_service_1.NotificationsService,
        loyalty_service_1.LoyaltyService,
        order_payment_confirmed_service_1.OrderPaymentConfirmedNotificationService,
        bank_transfer_evidence_uploaded_service_1.BankTransferEvidenceUploadedNotificationService])
], PaymentService);
//# sourceMappingURL=payment.service.js.map