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
exports.OrdersService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const cache_service_1 = require("../../../infrastructure/cache/cache.service");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const inventory_stock_service_1 = require("../inventory/services/inventory-stock.service");
const zoho_books_service_1 = require("../../integration/zoho/zoho-books.service");
const notifications_service_1 = require("../../notification/services/notifications.service");
const payment_service_1 = require("../../billing/payment/services/payment.service");
const loyalty_service_1 = require("../../loyalty/loyalty.service");
let OrdersService = class OrdersService {
    constructor(db, cache, stock, zohoBooks, notifications, paymentService, loyalty) {
        this.db = db;
        this.cache = cache;
        this.stock = stock;
        this.zohoBooks = zohoBooks;
        this.notifications = notifications;
        this.paymentService = paymentService;
        this.loyalty = loyalty;
    }
    async getOrder(companyId, orderId) {
        const order = await this.db
            .select()
            .from(schema_1.orders)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
            .execute();
        if (!order?.[0])
            throw new common_1.NotFoundException('Order not found');
        const rows = await this.db
            .select({
            item: schema_1.orderItems,
            imageUrl: schema_1.productImages.url,
        })
            .from(schema_1.orderItems)
            .leftJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.orderItems.variantId)))
            .leftJoin(schema_1.productImages, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productImages.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productImages.id, schema_1.productVariants.imageId)))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderItems.orderId, orderId)))
            .execute();
        const items = rows.map((r) => ({
            ...r.item,
            imageUrl: r.imageUrl ?? null,
        }));
        const events = await this.db
            .select()
            .from(schema_1.orderEvents)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderEvents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderEvents.orderId, orderId)))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.orderEvents.createdAt))
            .execute();
        return { ...order[0], items, events };
    }
    async getOrderStorefront(companyId, storeId, orderId) {
        const orderRows = await this.db
            .select()
            .from(schema_1.orders)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
            .execute();
        const order = orderRows?.[0];
        if (!order)
            throw new common_1.NotFoundException('Order not found');
        const rows = await this.db
            .select({
            item: schema_1.orderItems,
            imageUrl: schema_1.productImages.url,
        })
            .from(schema_1.orderItems)
            .leftJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.orderItems.variantId)))
            .leftJoin(schema_1.productImages, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productImages.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productImages.id, schema_1.productVariants.imageId)))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderItems.orderId, orderId)))
            .execute();
        const items = rows.map((r) => ({
            ...r.item,
            imageUrl: r.imageUrl ?? null,
        }));
        const events = await this.db
            .select()
            .from(schema_1.orderEvents)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderEvents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderEvents.orderId, orderId)))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.orderEvents.createdAt))
            .execute();
        const payRows = await this.db
            .select({
            id: schema_1.payments.id,
            method: schema_1.payments.method,
            status: schema_1.payments.status,
            provider: schema_1.payments.provider,
            amountMinor: schema_1.payments.amountMinor,
            currency: schema_1.payments.currency,
            createdAt: schema_1.payments.createdAt,
        })
            .from(schema_1.payments)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.payments.orderId, orderId)))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.payments.createdAt))
            .limit(1)
            .execute();
        const payment = payRows?.[0] ?? null;
        let evidenceCount = 0;
        let lastEvidenceUrl = null;
        if (payment?.id) {
            const evidenceRows = await this.db
                .select({
                id: schema_1.paymentFiles.id,
                url: schema_1.paymentFiles.url,
                createdAt: schema_1.paymentFiles.createdAt,
            })
                .from(schema_1.paymentFiles)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentFiles.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentFiles.paymentId, payment.id)))
                .orderBy((0, drizzle_orm_1.desc)(schema_1.paymentFiles.createdAt))
                .execute();
            evidenceCount = evidenceRows.length;
            lastEvidenceUrl = evidenceRows?.[0]?.url ?? null;
        }
        return {
            ...order,
            items,
            events,
            payment: payment ? { ...payment, evidenceCount, lastEvidenceUrl } : null,
        };
    }
    async listOrders(companyId, q) {
        const limit = Math.min(Number(q.limit ?? 50), 200);
        const offset = Number(q.offset ?? 0);
        const where = (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.storeId, q.storeId), q.status ? (0, drizzle_orm_1.eq)(schema_1.orders.status, q.status) : undefined, q.channel ? (0, drizzle_orm_1.eq)(schema_1.orders.channel, q.channel) : undefined, q.search
            ? (0, drizzle_orm_1.or)((0, drizzle_orm_1.ilike)(schema_1.orders.orderNumber, `%${q.search}%`), (0, drizzle_orm_1.ilike)((0, drizzle_orm_1.sql) `${schema_1.orders.id}::text`, `%${q.search}%`), (0, drizzle_orm_1.ilike)((0, drizzle_orm_1.sql) `${schema_1.orders.shippingAddress}::text`, `%${q.search}%`))
            : undefined);
        const rows = await this.db
            .select()
            .from(schema_1.orders)
            .where(where)
            .orderBy((0, drizzle_orm_1.desc)(schema_1.orders.createdAt))
            .limit(limit)
            .offset(offset)
            .execute();
        const [{ count }] = await this.db
            .select({ count: (0, drizzle_orm_1.sql) `count(*)` })
            .from(schema_1.orders)
            .where(where)
            .execute();
        const orderIds = rows.map((o) => o.id);
        const itemSummaryMap = new Map();
        if (orderIds.length > 0) {
            const itemRows = await this.db
                .select({
                orderId: schema_1.orderItems.orderId,
                name: schema_1.orderItems.name,
                variantId: schema_1.orderItems.variantId,
                imageUrl: schema_1.productImages.url,
            })
                .from(schema_1.orderItems)
                .leftJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.orderItems.variantId)))
                .leftJoin(schema_1.productImages, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productImages.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productImages.id, schema_1.productVariants.imageId)))
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.sql) `${schema_1.orderItems.orderId} = ANY(${drizzle_orm_1.sql.raw(`ARRAY[${orderIds.map((id) => `'${id}'`).join(',')}]::uuid[]`)})`))
                .orderBy(schema_1.orderItems.orderId, schema_1.orderItems.createdAt)
                .execute();
            for (const row of itemRows) {
                const existing = itemSummaryMap.get(row.orderId);
                if (!existing) {
                    itemSummaryMap.set(row.orderId, {
                        itemCount: 1,
                        firstItemName: row.name ?? null,
                        firstItemImageUrl: row.imageUrl ?? null,
                    });
                }
                else {
                    existing.itemCount += 1;
                }
            }
        }
        const enrichedRows = rows.map((order) => {
            const summary = itemSummaryMap.get(order.id);
            return {
                ...order,
                itemCount: summary?.itemCount ?? 0,
                firstItemName: summary?.firstItemName ?? null,
                firstItemImageUrl: summary?.firstItemImageUrl ?? null,
            };
        });
        return { rows: enrichedRows, count: Number(count ?? 0), limit, offset };
    }
    async markPaid(companyId, orderId, user, ip) {
        const result = await this.db.transaction(async (tx) => {
            const [before] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!before)
                throw new common_1.NotFoundException('Order not found');
            if (before.status !== 'pending_payment') {
                throw new common_1.BadRequestException('Only pending_payment orders can be marked paid');
            }
            const [after] = await tx
                .update(schema_1.orders)
                .set({ status: 'paid', updatedAt: new Date(), paidAt: new Date() })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .returning()
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: 'marked_paid',
                fromStatus: before.status,
                toStatus: after.status,
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: 'Order marked as paid',
            });
            return after;
        });
        await this.cache.bumpCompanyVersion(companyId);
        this.loyalty
            .creditForOrder(companyId, result.customerId ?? null, orderId, Number(result.total ?? 0))
            .catch(() => null);
        this.notifications
            .create({
            companyId,
            type: 'payment_received',
            title: 'Order marked as paid',
            body: `Order #${result.orderNumber ?? orderId} has been marked as paid`,
            data: {
                orderId,
                orderNumber: result.orderNumber ?? null,
            },
            channel: 'in_app',
        })
            .catch(console.error);
        return result;
    }
    async recordPayment(companyId, orderId, dto, userId) {
        const [inv] = await this.db
            .select({
            id: schema_1.invoices.id,
            currency: schema_1.invoices.currency,
            status: schema_1.invoices.status,
        })
            .from(schema_1.invoices)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.orderId, orderId), (0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId)))
            .limit(1)
            .execute();
        if (inv && inv.status !== 'paid' && inv.status !== 'void') {
            return this.paymentService.recordInvoicePayment({
                invoiceId: inv.id,
                amount: dto.amount,
                currency: inv.currency,
                method: dto.method,
                reference: dto.reference,
            }, companyId, userId);
        }
        const [order] = await this.db
            .select({ currency: schema_1.orders.currency })
            .from(schema_1.orders)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId)))
            .limit(1)
            .execute();
        if (!order)
            throw new common_1.NotFoundException('Order not found');
        return this.paymentService.recordOrderPayment({
            orderId,
            amount: dto.amount,
            currency: order.currency,
            method: dto.method,
            reference: dto.reference,
            note: dto.note,
        }, companyId, userId);
    }
    async fulfillOrder(companyId, orderId, user, ip) {
        const [sub] = await this.db
            .select({ planName: schema_1.subscriptionPlans.name })
            .from(schema_1.companySubscriptions)
            .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
            .where((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.companyId, companyId))
            .limit(1)
            .execute();
        if (sub?.planName === 'Custom') {
            throw new common_1.BadRequestException('Custom plan accounts use the dispatch workflow. Ask your warehouse team to confirm the dispatch.');
        }
        const result = await this.db.transaction(async (tx) => {
            const [order] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!order)
                throw new common_1.NotFoundException('Order not found');
            if (order.status !== 'paid' && order.status !== 'lay_buy') {
                throw new common_1.BadRequestException('Only paid or lay-buy orders can be fulfilled');
            }
            const origin = order.originInventoryLocationId;
            if (!origin) {
                throw new common_1.BadRequestException('Order is missing an inventory location — cannot deduct stock');
            }
            const items = await tx
                .select()
                .from(schema_1.orderItems)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderItems.orderId, orderId)))
                .execute();
            for (const it of items) {
                if (!it.variantId)
                    continue;
                const qty = Number(it.quantity ?? 0);
                if (qty <= 0)
                    continue;
                await this.stock.reserveForOrderInTx(tx, companyId, orderId, origin, it.variantId, qty, `Reserved for direct fulfillment of order ${order.orderNumber ?? orderId}`);
            }
            await this.stock.fulfillOrderReservationsInTx(tx, companyId, orderId);
            const [updated] = await tx
                .update(schema_1.orders)
                .set({ status: 'fulfilled', updatedAt: new Date() })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .returning()
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: 'dispatched',
                fromStatus: order.status,
                toStatus: 'fulfilled',
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: 'Order fulfilled directly — stock deducted',
            });
            return updated;
        });
        await this.cache.bumpCompanyVersion(companyId);
        this.notifications
            .create({
            companyId,
            type: 'order_fulfilled',
            title: 'Order fulfilled',
            body: `Order #${result.orderNumber ?? orderId} has been fulfilled`,
            data: { orderId, orderNumber: result.orderNumber ?? null },
            channel: 'in_app',
        })
            .catch(console.error);
        return result;
    }
    async cancel(companyId, orderId, user, ip, opts) {
        const result = await this.db.transaction(async (tx) => {
            const [before] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!before)
                throw new common_1.NotFoundException('Order not found');
            const cancellableStatuses = [
                'pending_payment',
                'lay_buy',
                'paid',
                'awaiting_dispatch',
            ];
            if (!cancellableStatuses.includes(before.status)) {
                throw new common_1.BadRequestException(`Cannot cancel order with status: ${before.status}`);
            }
            const [inv] = await tx
                .select({ id: schema_1.invoices.id, paidMinor: schema_1.invoices.paidMinor })
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.orderId, orderId)))
                .execute();
            const paidMinor = Number(inv?.paidMinor ?? 0);
            if (paidMinor > 0 && !opts?.forceRefund) {
                throw new common_1.BadRequestException(`This order has already been paid. To cancel it, please confirm you want to process a refund.`);
            }
            if (before.status === 'awaiting_dispatch') {
                const [pendingDispatch] = await tx
                    .select()
                    .from(schema_1.orderDispatches)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderDispatches.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderDispatches.orderId, orderId), (0, drizzle_orm_1.eq)(schema_1.orderDispatches.status, 'pending')))
                    .limit(1)
                    .execute();
                if (pendingDispatch) {
                    await tx
                        .update(schema_1.orderDispatches)
                        .set({
                        status: 'cancelled',
                        updatedAt: new Date(),
                    })
                        .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderDispatches.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderDispatches.id, pendingDispatch.id)))
                        .execute();
                }
            }
            const newStatus = paidMinor > 0 && opts?.forceRefund ? 'refunded' : 'cancelled';
            const orderInvoices = await tx
                .select({ id: schema_1.invoices.id, status: schema_1.invoices.status })
                .from(schema_1.invoices)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoices.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.invoices.orderId, orderId)))
                .execute();
            for (const inv of orderInvoices) {
                if (inv.status !== 'void') {
                    await tx
                        .update(schema_1.invoices)
                        .set({
                        status: 'void',
                        voidedAt: new Date(),
                        voidReason: newStatus === 'refunded'
                            ? 'Order cancelled and flagged for refund'
                            : 'Order cancelled',
                        updatedAt: new Date(),
                    })
                        .where((0, drizzle_orm_1.eq)(schema_1.invoices.id, inv.id))
                        .execute();
                }
            }
            const items = await tx
                .select()
                .from(schema_1.orderItems)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderItems.orderId, orderId)))
                .execute();
            const origin = before.originInventoryLocationId;
            if (origin && before.fulfillmentModel === 'stock_first') {
                for (const it of items) {
                    if (!it.variantId)
                        continue;
                    const qty = Number(it.quantity ?? 0);
                    if (qty <= 0)
                        continue;
                    await this.stock.releaseReservationInTx(tx, companyId, orderId, origin, it.variantId, qty);
                }
            }
            const [after] = await tx
                .update(schema_1.orders)
                .set({ status: newStatus, updatedAt: new Date() })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .returning()
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: newStatus === 'refunded' ? 'refunded' : 'cancelled',
                fromStatus: before.status,
                toStatus: after.status,
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: newStatus === 'refunded'
                    ? `Order cancelled and flagged for refund${opts?.refundNote ? `: ${opts.refundNote}` : ''}`
                    : 'Order cancelled',
            });
            return after;
        });
        await this.cache.bumpCompanyVersion(companyId);
        this.notifications
            .create({
            companyId,
            type: 'order_cancelled',
            title: result.status === 'refunded'
                ? 'Order cancelled & refunded'
                : 'Order cancelled',
            body: `Order #${result.orderNumber ?? orderId} has been ${result.status === 'refunded' ? 'cancelled and flagged for refund' : 'cancelled'}`,
            data: {
                orderId,
                orderNumber: result.orderNumber ?? null,
                status: result.status,
            },
            channel: 'in_app',
        })
            .catch(console.error);
        return result;
    }
    async convertToLayBuy(companyId, orderId, user, ip) {
        const result = await this.db.transaction(async (tx) => {
            const [before] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!before)
                throw new common_1.NotFoundException('Order not found');
            if (before.status !== 'pending_payment' && before.status !== 'draft') {
                throw new common_1.BadRequestException('Only pending_payment or draft orders can be converted to lay-buy');
            }
            const [after] = await tx
                .update(schema_1.orders)
                .set({ status: 'lay_buy', updatedAt: new Date() })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .returning()
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: 'converted_to_lay_buy',
                fromStatus: before.status,
                toStatus: after.status,
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: 'Order converted to lay-buy — fulfillment before payment',
            });
            return after;
        });
        await this.cache.bumpCompanyVersion(companyId);
        return result;
    }
    async updateCustomerAndShipping(companyId, orderId, payload, user, ip) {
        return this.db.transaction(async (tx) => {
            const [order] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!order) {
                throw new common_1.NotFoundException('Order not found');
            }
            if (order.status === 'fulfilled' || order.status === 'cancelled') {
                throw new common_1.BadRequestException('Customer/shipping cannot be changed for this order status');
            }
            let customerId = payload.customerId ?? null;
            if (!customerId && payload.createCustomer) {
                const email = payload.createCustomer.email.trim().toLowerCase();
                const existingCustomer = await tx.query.customers.findFirst({
                    where: (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.customers.billingEmail, email)),
                });
                if (existingCustomer) {
                    customerId = existingCustomer.id;
                }
                else {
                    const displayName = [
                        payload.createCustomer.firstName,
                        payload.createCustomer.lastName,
                    ]
                        .filter(Boolean)
                        .join(' ')
                        .trim();
                    const [createdCustomer] = await tx
                        .insert(schema_1.customers)
                        .values({
                        companyId,
                        storeId: order.storeId,
                        billingEmail: email,
                        firstName: payload.createCustomer.firstName ?? null,
                        lastName: payload.createCustomer.lastName ?? null,
                        displayName: displayName || email,
                        phone: payload.createCustomer.phone ?? null,
                        isActive: true,
                    })
                        .returning()
                        .execute();
                    customerId = createdCustomer.id;
                }
            }
            if (!customerId) {
                throw new common_1.BadRequestException('customerId or createCustomer is required');
            }
            const customer = await tx.query.customers.findFirst({
                where: (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.customers.id, customerId)),
            });
            if (!customer) {
                throw new common_1.BadRequestException('Customer not found');
            }
            if (customer.storeId && customer.storeId !== order.storeId) {
                throw new common_1.BadRequestException('Customer does not belong to this store');
            }
            const customerAddressRows = await tx
                .select()
                .from(schema_1.customerAddresses)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customerAddresses.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.customerAddresses.customerId, customerId)))
                .execute();
            if (!customerAddressRows.length) {
                throw new common_1.BadRequestException('Customer has no saved addresses');
            }
            const shippingAddress = payload.shippingAddressId
                ? (customerAddressRows.find((a) => a.id === payload.shippingAddressId) ?? null)
                : (customerAddressRows.find((a) => a.isDefaultShipping) ??
                    customerAddressRows[0] ??
                    null);
            if (!shippingAddress) {
                throw new common_1.BadRequestException('Shipping address not found for customer');
            }
            let billingAddress = payload.billingAddressId
                ? (customerAddressRows.find((a) => a.id === payload.billingAddressId) ??
                    null)
                : (customerAddressRows.find((a) => a.isDefaultBilling) ??
                    shippingAddress);
            if (!billingAddress) {
                billingAddress = shippingAddress;
            }
            const orderItemsRows = await tx
                .select({
                quantity: schema_1.orderItems.quantity,
                weight: schema_1.productVariants.weight,
            })
                .from(schema_1.orderItems)
                .leftJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, schema_1.orderItems.companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.orderItems.variantId)))
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orderItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orderItems.orderId, orderId)))
                .execute();
            const totalWeightGrams = orderItemsRows.reduce((sum, row) => {
                const qty = Number(row.quantity ?? 0);
                const weight = Number(row.weight ?? 0);
                return sum + qty * weight;
            }, 0);
            const shippingQuote = await this.getShippingQuoteForOrder(companyId, {
                storeId: order.storeId,
                shippingAddress,
                totalWeightGrams,
                shippingRateId: payload.shippingRateId ?? null,
            });
            const subtotal = Number(order.subtotal ?? 0);
            const taxTotal = Number(order.taxTotal ?? 0);
            const discountTotal = Number(order.discountTotal ?? 0);
            const shippingTotal = Number(shippingQuote.amount ?? 0);
            const total = subtotal + taxTotal + shippingTotal - discountTotal;
            const subtotalMinor = Number(order.subtotalMinor ?? 0);
            const taxTotalMinor = Number(order.taxTotalMinor ?? 0);
            const discountTotalMinor = Number(order.discountTotalMinor ?? 0);
            const shippingTotalMinor = Math.round(shippingTotal * 100);
            const totalMinor = subtotalMinor + taxTotalMinor + shippingTotalMinor - discountTotalMinor;
            const shippingSnapshot = {
                customerAddressId: shippingAddress.id,
                label: shippingAddress.label ?? null,
                firstName: shippingAddress.firstName ?? null,
                lastName: shippingAddress.lastName ?? null,
                email: customer.billingEmail ?? null,
                phone: shippingAddress.phone ?? customer.phone ?? null,
                address1: shippingAddress.line1 ?? null,
                address2: shippingAddress.line2 ?? null,
                city: shippingAddress.city ?? null,
                state: shippingAddress.state ?? null,
                postalCode: shippingAddress.postalCode ?? null,
                country: shippingAddress.country ?? null,
                isDefaultShipping: shippingAddress.isDefaultShipping ?? false,
            };
            const billingSnapshot = {
                customerAddressId: billingAddress.id,
                label: billingAddress.label ?? null,
                firstName: billingAddress.firstName ?? null,
                lastName: billingAddress.lastName ?? null,
                email: customer.billingEmail ?? null,
                phone: billingAddress.phone ?? customer.phone ?? null,
                address1: billingAddress.line1 ?? null,
                address2: billingAddress.line2 ?? null,
                city: billingAddress.city ?? null,
                state: billingAddress.state ?? null,
                postalCode: billingAddress.postalCode ?? null,
                country: billingAddress.country ?? null,
                isDefaultBilling: billingAddress.isDefaultBilling ?? false,
            };
            const shippingQuoteSnapshot = shippingQuote
                ? {
                    zone: null,
                    rate: null,
                    amount: shippingQuote.amount ?? 0,
                    totalWeightGrams,
                }
                : null;
            const [updated] = await tx
                .update(schema_1.orders)
                .set({
                customerId,
                shippingZoneId: null,
                selectedShippingRateId: null,
                shippingAddress: shippingSnapshot,
                billingAddress: billingSnapshot,
                shippingMethodLabel: null,
                deliveryMethodType: 'shipping',
                shippingQuote: shippingQuoteSnapshot,
                shippingTotal: String(shippingTotal),
                total: String(total),
                shippingTotalMinor,
                totalMinor,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .returning()
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: 'shipping_updated',
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: 'Order customer/shipping details updated',
            });
            return updated;
        });
    }
    async updateShippingFee(companyId, orderId, shippingAmount, user, ip) {
        const result = await this.db.transaction(async (tx) => {
            const [order] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .for('update')
                .execute();
            if (!order)
                throw new common_1.NotFoundException('Order not found');
            if (['fulfilled', 'cancelled', 'refunded'].includes(order.status)) {
                throw new common_1.BadRequestException(`Cannot update shipping on a ${order.status} order`);
            }
            if (shippingAmount < 0) {
                throw new common_1.BadRequestException('Shipping amount cannot be negative');
            }
            const subtotalNum = Number(order.subtotal ?? 0);
            const discountNum = Number(order.discountTotal ?? 0);
            const shippingTotalMinor = Math.round(shippingAmount * 100);
            const totalNum = subtotalNum + shippingAmount - discountNum;
            const subtotalMinor = Number(order.subtotalMinor ?? 0);
            const discountTotalMinor = Number(order.discountTotalMinor ?? 0);
            const totalMinor = subtotalMinor + shippingTotalMinor - discountTotalMinor;
            await tx
                .update(schema_1.orders)
                .set({
                shippingTotal: String(shippingAmount),
                shippingTotalMinor: shippingTotalMinor,
                total: Math.max(totalNum, 0).toFixed(2),
                totalMinor: Math.max(totalMinor, 0),
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .execute();
            await tx.insert(schema_1.orderEvents).values({
                companyId,
                orderId,
                type: 'shipping_updated',
                actorUserId: user?.id ?? null,
                ipAddress: ip ?? null,
                message: `Shipping fee updated to ${shippingAmount}`,
            });
            const [updated] = await tx
                .select()
                .from(schema_1.orders)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.id, orderId)))
                .execute();
            return updated;
        });
        await this.cache.bumpCompanyVersion(companyId);
        return result;
    }
    async getShippingQuoteForOrder(_companyId, _args) {
        return { zone: null, rate: null, amount: 0 };
    }
};
exports.OrdersService = OrdersService;
exports.OrdersService = OrdersService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, cache_service_1.CacheService,
        inventory_stock_service_1.InventoryStockService,
        zoho_books_service_1.ZohoBooksService,
        notifications_service_1.NotificationsService,
        payment_service_1.PaymentService,
        loyalty_service_1.LoyaltyService])
], OrdersService);
//# sourceMappingURL=orders.service.js.map