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
exports.DiscountValidationService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
let DiscountValidationService = class DiscountValidationService {
    constructor(db) {
        this.db = db;
    }
    async validate(companyId, storeId, rawCode, ctx) {
        const code = rawCode.trim().toUpperCase();
        const [discount] = await this.db
            .select()
            .from(schema_1.discountCodes)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.code, code), (0, drizzle_orm_1.isNull)(schema_1.discountCodes.deletedAt)))
            .execute();
        if (!discount)
            return { valid: false, reason: 'Invalid discount code' };
        return this.validateDiscountRow(companyId, storeId, discount, ctx);
    }
    async revalidateById(companyId, storeId, discountCodeId, ctx) {
        const [discount] = await this.db
            .select()
            .from(schema_1.discountCodes)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.id, discountCodeId), (0, drizzle_orm_1.isNull)(schema_1.discountCodes.deletedAt)))
            .execute();
        if (!discount)
            return { valid: false, reason: 'Invalid discount code' };
        return this.validateDiscountRow(companyId, storeId, discount, ctx);
    }
    async validateDiscountRow(companyId, storeId, discount, ctx) {
        if (!discount.isActive)
            return { valid: false, reason: 'This discount code is no longer active' };
        const now = new Date();
        if (discount.startsAt && now < discount.startsAt) {
            return { valid: false, reason: 'This discount code is not active yet' };
        }
        if (discount.endsAt && now > discount.endsAt) {
            return { valid: false, reason: 'This discount code has expired' };
        }
        const minPurchase = discount.minimumPurchaseAmount
            ? Number(discount.minimumPurchaseAmount)
            : 0;
        if (ctx.subtotal < minPurchase) {
            return {
                valid: false,
                reason: `Minimum purchase of ${minPurchase} required for this code`,
            };
        }
        if (discount.usageLimitTotal != null &&
            discount.timesRedeemed >= discount.usageLimitTotal) {
            return {
                valid: false,
                reason: 'This discount code has reached its usage limit',
            };
        }
        const identityFilter = ctx.customerId
            ? (0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.customerId, ctx.customerId)
            : ctx.guestToken
                ? (0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.guestToken, ctx.guestToken)
                : null;
        if (identityFilter) {
            const [{ value: usedCount }] = await this.db
                .select({ value: (0, drizzle_orm_1.count)() })
                .from(schema_1.discountCodeRedemptions)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.discountCodeId, discount.id), identityFilter, (0, drizzle_orm_1.ne)(schema_1.discountCodeRedemptions.status, 'released'), (0, drizzle_orm_1.ne)(schema_1.discountCodeRedemptions.cartId, ctx.cartId)))
                .execute();
            if (Number(usedCount) >= discount.usageLimitPerCustomer) {
                return {
                    valid: false,
                    reason: 'You have already used this discount code',
                };
            }
        }
        if (discount.eligibility === 'first_time_customer') {
            const identity = ctx.customerId
                ? (0, drizzle_orm_1.eq)(schema_1.orders.customerId, ctx.customerId)
                : null;
            if (identity) {
                const [{ value: priorOrders }] = await this.db
                    .select({ value: (0, drizzle_orm_1.count)() })
                    .from(schema_1.orders)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.orders.storeId, storeId), identity, (0, drizzle_orm_1.ne)(schema_1.orders.status, 'cancelled')))
                    .execute();
                if (Number(priorOrders) > 0) {
                    return {
                        valid: false,
                        reason: 'This code is only valid for first-time customers',
                    };
                }
            }
        }
        const discountAmount = this.computeDiscountAmount(discount, ctx.subtotal);
        return {
            valid: true,
            discountCodeId: discount.id,
            discountAmount,
            type: discount.type,
        };
    }
    computeDiscountAmount(discount, subtotal) {
        if (discount.type === 'free_shipping')
            return 0;
        if (discount.type === 'percentage') {
            const pct = Number(discount.value ?? 0);
            let amount = (subtotal * pct) / 100;
            if (discount.maxDiscountAmount != null) {
                amount = Math.min(amount, Number(discount.maxDiscountAmount));
            }
            return Math.min(amount, subtotal);
        }
        const fixed = Number(discount.value ?? 0);
        return Math.min(fixed, subtotal);
    }
    async reserveRedemption(companyId, storeId, discountCodeId, ctx) {
        return this.db.transaction(async (tx) => {
            const [locked] = await tx
                .select()
                .from(schema_1.discountCodes)
                .where((0, drizzle_orm_1.eq)(schema_1.discountCodes.id, discountCodeId))
                .for('update')
                .execute();
            if (!locked)
                throw new Error('Discount code not found');
            if (locked.usageLimitTotal != null &&
                locked.timesRedeemed >= locked.usageLimitTotal) {
                throw new Error('This discount code has reached its usage limit');
            }
            await tx
                .delete(schema_1.discountCodeRedemptions)
                .where((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.cartId, ctx.cartId))
                .execute();
            await tx
                .insert(schema_1.discountCodeRedemptions)
                .values({
                companyId,
                storeId,
                discountCodeId,
                cartId: ctx.cartId,
                customerId: ctx.customerId ?? null,
                guestToken: ctx.guestToken ?? null,
                discountAmount: String(ctx.discountAmount),
                status: 'reserved',
            })
                .execute();
            await tx
                .update(schema_1.discountCodes)
                .set({ timesRedeemed: locked.timesRedeemed + 1 })
                .where((0, drizzle_orm_1.eq)(schema_1.discountCodes.id, discountCodeId))
                .execute();
        });
    }
    async releaseRedemption(cartId) {
        return this.db.transaction(async (tx) => {
            const [redemption] = await tx
                .select()
                .from(schema_1.discountCodeRedemptions)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.cartId, cartId), (0, drizzle_orm_1.ne)(schema_1.discountCodeRedemptions.status, 'released')))
                .execute();
            if (!redemption)
                return;
            await tx
                .update(schema_1.discountCodeRedemptions)
                .set({ status: 'released' })
                .where((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.id, redemption.id))
                .execute();
            await tx
                .update(schema_1.discountCodes)
                .set({
                timesRedeemed: (0, drizzle_orm_1.sql) `GREATEST(${schema_1.discountCodes.timesRedeemed} - 1, 0)`,
            })
                .where((0, drizzle_orm_1.eq)(schema_1.discountCodes.id, redemption.discountCodeId))
                .execute();
        });
    }
    async confirmRedemption(cartId, orderId, checkoutId) {
        await this.db
            .update(schema_1.discountCodeRedemptions)
            .set({ status: 'confirmed', orderId, checkoutId: checkoutId ?? null })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.cartId, cartId), (0, drizzle_orm_1.ne)(schema_1.discountCodeRedemptions.status, 'released')))
            .execute();
    }
};
exports.DiscountValidationService = DiscountValidationService;
exports.DiscountValidationService = DiscountValidationService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object])
], DiscountValidationService);
//# sourceMappingURL=discount-validation.service.js.map