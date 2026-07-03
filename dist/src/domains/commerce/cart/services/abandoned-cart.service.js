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
var AbandonedCartService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AbandonedCartService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const crypto_1 = require("crypto");
const config_1 = require("@nestjs/config");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
const abandoned_cart_notification_service_1 = require("../../../notification/services/abandoned-cart-notification.service");
const cache_service_1 = require("../../../../infrastructure/cache/cache.service");
const credits_service_1 = require("../../../credits/credits.service");
const ABANDON_AFTER_MS = 60 * 60 * 1000;
const RECOVERY_TTL_MS = 48 * 60 * 60 * 1000;
function formatMoney(minor, currency) {
    try {
        return new Intl.NumberFormat('en-NG', {
            style: 'currency',
            currency: currency || 'NGN',
            minimumFractionDigits: 0,
        }).format(minor / 100);
    }
    catch {
        return `${currency} ${(minor / 100).toFixed(2)}`;
    }
}
let AbandonedCartService = AbandonedCartService_1 = class AbandonedCartService {
    constructor(db, notifications, config, cache, credits) {
        this.db = db;
        this.notifications = notifications;
        this.config = config;
        this.cache = cache;
        this.credits = credits;
        this.logger = new common_1.Logger(AbandonedCartService_1.name);
    }
    async markAndNotifyAbandoned() {
        const cutoff = new Date(Date.now() - ABANDON_AFTER_MS);
        const stale = await this.db
            .select({
            id: schema_1.carts.id,
            companyId: schema_1.carts.companyId,
            storeId: schema_1.carts.storeId,
            customerId: schema_1.carts.customerId,
            total: schema_1.carts.total,
            currency: schema_1.carts.currency,
        })
            .from(schema_1.carts)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.carts.status, 'active'), (0, drizzle_orm_1.lte)(schema_1.carts.lastActivityAt, cutoff), (0, drizzle_orm_1.isNull)(schema_1.carts.convertedOrderId), (0, drizzle_orm_1.isNull)(schema_1.carts.abandonedAt)));
        if (!stale.length)
            return;
        this.logger.log(`[AbandonedCart] Marking ${stale.length} carts as abandoned`);
        const now = new Date();
        for (const cart of stale) {
            await this.db
                .update(schema_1.carts)
                .set({ status: 'abandoned', abandonedAt: now })
                .where((0, drizzle_orm_1.eq)(schema_1.carts.id, cart.id));
        }
        const companyIds = [...new Set(stale.map((c) => c.companyId))];
        for (const cart of stale) {
            if (!cart.customerId)
                continue;
            try {
                await this.sendRecoveryEmailForCart(cart.id, cart.companyId);
            }
            catch (err) {
                this.logger.warn(`[AbandonedCart] Failed to send recovery for cart ${cart.id}: ${err?.message}`);
            }
        }
        await Promise.all(companyIds.map((id) => this.cache.bumpCompanyVersion(id)));
    }
    async listAbandonedCarts(companyId, opts) {
        const cacheKey = [
            'abandoned-carts',
            opts.storeId ?? 'all',
            String(opts.limit),
            String(opts.offset),
        ];
        return this.cache.getOrSetVersioned(companyId, cacheKey, () => this.db
            .select({
            id: schema_1.carts.id,
            storeId: schema_1.carts.storeId,
            storeName: schema_1.stores.name,
            customerId: schema_1.carts.customerId,
            customerEmail: schema_1.customers.billingEmail,
            customerFirstName: schema_1.customers.firstName,
            customerLastName: schema_1.customers.lastName,
            currency: schema_1.carts.currency,
            total: schema_1.carts.total,
            abandonedAt: schema_1.carts.abandonedAt,
            recoverySentAt: schema_1.carts.recoverySentAt,
            itemCount: (0, drizzle_orm_1.sql) `(
            SELECT COUNT(*) FROM cart_items ci WHERE ci.cart_id = ${schema_1.carts.id}
          )::int`,
        })
            .from(schema_1.carts)
            .leftJoin(schema_1.customers, (0, drizzle_orm_1.eq)(schema_1.customers.id, schema_1.carts.customerId))
            .leftJoin(schema_1.stores, (0, drizzle_orm_1.eq)(schema_1.stores.id, schema_1.carts.storeId))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.carts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.carts.status, 'abandoned'), (0, drizzle_orm_1.sql) `(SELECT COUNT(*) FROM cart_items ci WHERE ci.cart_id = ${schema_1.carts.id}) > 0`, opts.storeId ? (0, drizzle_orm_1.eq)(schema_1.carts.storeId, opts.storeId) : undefined))
            .orderBy((0, drizzle_orm_1.sql) `${schema_1.carts.abandonedAt} DESC NULLS LAST`)
            .limit(opts.limit)
            .offset(opts.offset), { ttlSeconds: 120 });
    }
    async getAbandonedCart(companyId, cartId) {
        const [cart] = await this.db
            .select({
            id: schema_1.carts.id,
            storeId: schema_1.carts.storeId,
            storeName: schema_1.stores.name,
            customerId: schema_1.carts.customerId,
            customerEmail: schema_1.customers.billingEmail,
            customerFirstName: schema_1.customers.firstName,
            customerLastName: schema_1.customers.lastName,
            currency: schema_1.carts.currency,
            total: schema_1.carts.total,
            subtotal: schema_1.carts.subtotal,
            abandonedAt: schema_1.carts.abandonedAt,
            recoverySentAt: schema_1.carts.recoverySentAt,
            recoveryTokenExpiresAt: schema_1.carts.recoveryTokenExpiresAt,
        })
            .from(schema_1.carts)
            .leftJoin(schema_1.customers, (0, drizzle_orm_1.eq)(schema_1.customers.id, schema_1.carts.customerId))
            .leftJoin(schema_1.stores, (0, drizzle_orm_1.eq)(schema_1.stores.id, schema_1.carts.storeId))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.carts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.carts.id, cartId)));
        if (!cart)
            throw new common_1.NotFoundException('Cart not found');
        const items = await this.db
            .select({
            id: schema_1.cartItems.id,
            name: schema_1.cartItems.name,
            sku: schema_1.cartItems.sku,
            quantity: schema_1.cartItems.quantity,
            unitPrice: schema_1.cartItems.unitPrice,
            lineTotal: schema_1.cartItems.lineTotal,
        })
            .from(schema_1.cartItems)
            .where((0, drizzle_orm_1.eq)(schema_1.cartItems.cartId, cartId));
        return { ...cart, items };
    }
    async sendRecovery(companyId, cartId) {
        const [cart] = await this.db
            .select({
            id: schema_1.carts.id,
            companyId: schema_1.carts.companyId,
            status: schema_1.carts.status,
        })
            .from(schema_1.carts)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.carts.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.carts.id, cartId)));
        if (!cart)
            throw new common_1.NotFoundException('Cart not found');
        if (cart.status !== 'abandoned') {
            throw new common_1.BadRequestException('Cart is not abandoned');
        }
        await this.sendRecoveryEmailForCart(cartId, companyId);
        return { sent: true };
    }
    async recoverByToken(token) {
        if (!token)
            throw new common_1.BadRequestException('Recovery token required');
        const [cart] = await this.db
            .select({
            id: schema_1.carts.id,
            status: schema_1.carts.status,
            guestToken: schema_1.carts.guestToken,
            customerId: schema_1.carts.customerId,
            recoveryTokenExpiresAt: schema_1.carts.recoveryTokenExpiresAt,
            companyId: schema_1.carts.companyId,
            storeId: schema_1.carts.storeId,
        })
            .from(schema_1.carts)
            .where((0, drizzle_orm_1.eq)(schema_1.carts.recoveryToken, token));
        if (!cart)
            throw new common_1.NotFoundException('Invalid or expired recovery link');
        if (cart.recoveryTokenExpiresAt &&
            cart.recoveryTokenExpiresAt < new Date()) {
            throw new common_1.BadRequestException('Recovery link has expired');
        }
        const newExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await this.db
            .update(schema_1.carts)
            .set({
            status: 'active',
            abandonedAt: null,
            recoveryToken: null,
            recoveryTokenExpiresAt: null,
            lastActivityAt: new Date(),
            expiresAt: newExpiry,
        })
            .where((0, drizzle_orm_1.eq)(schema_1.carts.id, cart.id));
        const items = await this.db
            .select()
            .from(schema_1.cartItems)
            .where((0, drizzle_orm_1.eq)(schema_1.cartItems.cartId, cart.id));
        return {
            cartId: cart.id,
            guestToken: cart.guestToken,
            customerId: cart.customerId,
            storeId: cart.storeId,
            items,
        };
    }
    async sendRecoveryEmailForCart(cartId, companyId) {
        const detail = await this.getAbandonedCart(companyId, cartId);
        if (!detail.customerEmail) {
            this.logger.debug(`[AbandonedCart] No email for cart ${cartId}, skipping`);
            return;
        }
        await this.credits.debit(companyId, 1, 'email', 'abandoned-cart', cartId);
        const token = (0, crypto_1.randomBytes)(32).toString('hex');
        const tokenExpiry = new Date(Date.now() + RECOVERY_TTL_MS);
        await this.db
            .update(schema_1.carts)
            .set({
            recoveryToken: token,
            recoveryTokenExpiresAt: tokenExpiry,
            recoverySentAt: new Date(),
        })
            .where((0, drizzle_orm_1.eq)(schema_1.carts.id, cartId));
        const storefrontUrl = this.config.get('STOREFRONT_URL') ?? 'https://lsahome.co';
        const recoveryUrl = `${storefrontUrl}/cart/recover?token=${token}`;
        const customerName = [detail.customerFirstName, detail.customerLastName]
            .filter(Boolean)
            .join(' ') || null;
        const totalMinor = Math.round(Number(detail.total ?? 0) * 100);
        try {
            await this.notifications.sendRecoveryEmail({
                to: detail.customerEmail,
                storeName: detail.storeName ?? 'Store',
                customerName,
                cartTotal: formatMoney(totalMinor, detail.currency ?? 'NGN'),
                currency: detail.currency ?? 'NGN',
                items: detail.items.map((i) => ({
                    name: i.name,
                    quantity: i.quantity,
                    unitPrice: formatMoney(Math.round(Number(i.unitPrice ?? 0) * 100), detail.currency ?? 'NGN'),
                })),
                recoveryUrl,
                abandonedAt: detail.abandonedAt?.toISOString() ?? null,
            });
        }
        catch (err) {
            await this.credits.refund(companyId, 1, 'email', 'abandoned-cart', cartId, 'Email send failed');
            throw err;
        }
        await this.cache.bumpCompanyVersion(companyId);
        this.logger.log(`[AbandonedCart] Recovery email sent for cart ${cartId} → ${detail.customerEmail}`);
    }
};
exports.AbandonedCartService = AbandonedCartService;
exports.AbandonedCartService = AbandonedCartService = AbandonedCartService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, abandoned_cart_notification_service_1.AbandonedCartNotificationService,
        config_1.ConfigService,
        cache_service_1.CacheService,
        credits_service_1.CreditService])
], AbandonedCartService);
//# sourceMappingURL=abandoned-cart.service.js.map