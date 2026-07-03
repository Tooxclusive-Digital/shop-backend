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
var LoyaltyService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.LoyaltyService = void 0;
exports.calcPointsToEarn = calcPointsToEarn;
exports.calcRedemptionValueMinor = calcRedemptionValueMinor;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../infrastructure/drizzle/schema");
const cache_service_1 = require("../../infrastructure/cache/cache.service");
function calcPointsToEarn(earnRate, earnAmount, orderAmountMajor) {
    if (earnAmount <= 0)
        return 0;
    return Math.floor((orderAmountMajor / earnAmount) * earnRate);
}
function calcRedemptionValueMinor(pointValueMinor, points) {
    return points * pointValueMinor;
}
let LoyaltyService = LoyaltyService_1 = class LoyaltyService {
    constructor(db, cache) {
        this.db = db;
        this.cache = cache;
        this.logger = new common_1.Logger(LoyaltyService_1.name);
    }
    async getSettings(companyId) {
        return this.cache.getOrSetVersioned(companyId, ['loyalty', 'settings'], async () => {
            const [row] = await this.db
                .select()
                .from(schema_1.loyaltySettings)
                .where((0, drizzle_orm_1.eq)(schema_1.loyaltySettings.companyId, companyId))
                .limit(1);
            return row ?? null;
        }, { ttlSeconds: 300 });
    }
    async upsertSettings(companyId, dto) {
        const [existing] = await this.db
            .select({ id: schema_1.loyaltySettings.id })
            .from(schema_1.loyaltySettings)
            .where((0, drizzle_orm_1.eq)(schema_1.loyaltySettings.companyId, companyId))
            .limit(1);
        let result;
        if (existing) {
            [result] = await this.db
                .update(schema_1.loyaltySettings)
                .set({ ...dto, updatedAt: new Date() })
                .where((0, drizzle_orm_1.eq)(schema_1.loyaltySettings.companyId, companyId))
                .returning();
        }
        else {
            [result] = await this.db
                .insert(schema_1.loyaltySettings)
                .values({ companyId, ...dto })
                .returning();
        }
        await this.cache.bumpCompanyVersion(companyId);
        return result;
    }
    async getBalance(companyId, customerId) {
        return this.cache.getOrSetVersioned(companyId, ['loyalty', 'balance', customerId], async () => {
            const [row] = await this.db
                .select({
                points: schema_1.loyaltyBalances.points,
                lifetimeEarned: schema_1.loyaltyBalances.lifetimeEarned,
            })
                .from(schema_1.loyaltyBalances)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.customerId, customerId)))
                .limit(1);
            const settings = await this.getSettings(companyId);
            const points = row?.points ?? 0;
            const valueMinor = calcRedemptionValueMinor(settings?.pointValueMinor ?? 1000, points);
            return {
                points,
                lifetimeEarned: row?.lifetimeEarned ?? 0,
                valueMinor,
                valueMajor: valueMinor / 100,
            };
        }, { ttlSeconds: 60 });
    }
    async getLedger(companyId, customerId, opts = {}) {
        const limit = Math.min(Number(opts.limit ?? 20), 100);
        const offset = Number(opts.offset ?? 0);
        return this.cache.getOrSetVersioned(companyId, ['loyalty', 'ledger', customerId, String(limit), String(offset)], () => this.db
            .select()
            .from(schema_1.loyaltyLedger)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.customerId, customerId)))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.loyaltyLedger.createdAt))
            .limit(limit)
            .offset(offset), { ttlSeconds: 60 });
    }
    async creditForOrder(companyId, customerId, orderId, orderAmountMajor) {
        if (!customerId)
            return;
        const settings = await this.getSettings(companyId);
        if (!settings?.enabled)
            return;
        const points = calcPointsToEarn(settings.earnRate, settings.earnAmount, orderAmountMajor);
        if (points <= 0)
            return;
        try {
            await this.db.transaction(async (tx) => {
                const [existing] = await tx
                    .select({ id: schema_1.loyaltyLedger.id })
                    .from(schema_1.loyaltyLedger)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.customerId, customerId), (0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.referenceId, orderId), (0, drizzle_orm_1.eq)(schema_1.loyaltyLedger.type, 'earn')))
                    .limit(1);
                if (existing)
                    return;
                await tx.insert(schema_1.loyaltyLedger).values({
                    companyId,
                    customerId,
                    points,
                    type: 'earn',
                    referenceId: orderId,
                    referenceType: 'order',
                    note: `Earned from order`,
                });
                await tx
                    .insert(schema_1.loyaltyBalances)
                    .values({
                    companyId,
                    customerId,
                    points,
                    lifetimeEarned: points,
                })
                    .onConflictDoUpdate({
                    target: [schema_1.loyaltyBalances.companyId, schema_1.loyaltyBalances.customerId],
                    set: {
                        points: (0, drizzle_orm_1.sql) `${schema_1.loyaltyBalances.points} + ${points}`,
                        lifetimeEarned: (0, drizzle_orm_1.sql) `${schema_1.loyaltyBalances.lifetimeEarned} + ${points}`,
                        updatedAt: new Date(),
                    },
                });
            });
            await this.cache.bumpCompanyVersion(companyId);
            this.logger.log(`[Loyalty] +${points} pts → customer ${customerId} (order ${orderId})`);
        }
        catch (err) {
            this.logger.error(`[Loyalty] creditForOrder failed for ${orderId}: ${err?.message}`);
        }
    }
    async redeemPoints(companyId, customerId, orderId, pointsToRedeem) {
        const settings = await this.getSettings(companyId);
        if (!settings?.enabled) {
            throw new common_1.BadRequestException('Loyalty programme is not enabled');
        }
        if (pointsToRedeem < (settings.minRedemptionPoints ?? 0)) {
            throw new common_1.BadRequestException(`Minimum redemption is ${settings.minRedemptionPoints} points`);
        }
        const [customer] = await this.db
            .select({ id: schema_1.customers.id })
            .from(schema_1.customers)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.id, customerId), (0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId)))
            .limit(1);
        if (!customer)
            throw new common_1.NotFoundException('Customer not found');
        const [order] = await this.db
            .select({
            id: schema_1.orders.id,
            subtotal: schema_1.orders.subtotal,
            discountTotal: schema_1.orders.discountTotal,
            taxTotal: schema_1.orders.taxTotal,
            shippingTotal: schema_1.orders.shippingTotal,
        })
            .from(schema_1.orders)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.orders.id, orderId), (0, drizzle_orm_1.eq)(schema_1.orders.companyId, companyId)))
            .limit(1);
        if (!order)
            throw new common_1.NotFoundException('Order not found');
        const discountMinor = calcRedemptionValueMinor(settings.pointValueMinor, pointsToRedeem);
        await this.db.transaction(async (tx) => {
            const [balRow] = await tx
                .select({ points: schema_1.loyaltyBalances.points })
                .from(schema_1.loyaltyBalances)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.customerId, customerId)))
                .for('update')
                .limit(1);
            const currentPoints = balRow?.points ?? 0;
            if (currentPoints < pointsToRedeem) {
                throw new common_1.BadRequestException(`Insufficient points. Available: ${currentPoints}`);
            }
            await tx.insert(schema_1.loyaltyLedger).values({
                companyId,
                customerId,
                points: -pointsToRedeem,
                type: 'redeem',
                referenceId: orderId,
                referenceType: 'order',
                note: `Redeemed against order`,
            });
            await tx
                .update(schema_1.loyaltyBalances)
                .set({
                points: (0, drizzle_orm_1.sql) `${schema_1.loyaltyBalances.points} - ${pointsToRedeem}`,
                updatedAt: new Date(),
            })
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.customerId, customerId)));
            const subtotalMajor = Number(order.subtotal ?? 0);
            const taxMajor = Number(order.taxTotal ?? 0);
            const shippingMajor = Number(order.shippingTotal ?? 0);
            const existingDiscountMajor = Number(order.discountTotal ?? 0);
            const addedMajor = discountMinor / 100;
            const newDiscountMajor = existingDiscountMajor + addedMajor;
            const newTotalMajor = Math.max(0, subtotalMajor + taxMajor + shippingMajor - newDiscountMajor);
            const newDiscountMinor = Math.round(newDiscountMajor * 100);
            const newTotalMinor = Math.round(newTotalMajor * 100);
            await tx
                .update(schema_1.orders)
                .set({
                discountTotal: String(newDiscountMajor),
                discountTotalMinor: newDiscountMinor,
                total: String(newTotalMajor),
                totalMinor: newTotalMinor,
            })
                .where((0, drizzle_orm_1.eq)(schema_1.orders.id, orderId));
        });
        await this.cache.bumpCompanyVersion(companyId);
        this.logger.log(`[Loyalty] -${pointsToRedeem} pts → customer ${customerId} (order ${orderId}, discount ₦${discountMinor / 100})`);
        return { pointsRedeemed: pointsToRedeem, discountMinor };
    }
    async adjustPoints(companyId, customerId, delta, note) {
        if (delta === 0)
            throw new common_1.BadRequestException('Delta cannot be zero');
        const [customer] = await this.db
            .select({ id: schema_1.customers.id })
            .from(schema_1.customers)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.id, customerId), (0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId)))
            .limit(1);
        if (!customer)
            throw new common_1.NotFoundException('Customer not found');
        await this.db.transaction(async (tx) => {
            if (delta < 0) {
                const [balRow] = await tx
                    .select({ points: schema_1.loyaltyBalances.points })
                    .from(schema_1.loyaltyBalances)
                    .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.customerId, customerId)))
                    .for('update')
                    .limit(1);
                const current = balRow?.points ?? 0;
                if (current + delta < 0) {
                    throw new common_1.BadRequestException(`Cannot reduce below zero. Current balance: ${current}`);
                }
            }
            await tx.insert(schema_1.loyaltyLedger).values({
                companyId,
                customerId,
                points: delta,
                type: 'adjust',
                referenceType: 'manual',
                note,
            });
            await tx
                .insert(schema_1.loyaltyBalances)
                .values({
                companyId,
                customerId,
                points: delta,
                lifetimeEarned: delta > 0 ? delta : 0,
            })
                .onConflictDoUpdate({
                target: [schema_1.loyaltyBalances.companyId, schema_1.loyaltyBalances.customerId],
                set: {
                    points: (0, drizzle_orm_1.sql) `${schema_1.loyaltyBalances.points} + ${delta}`,
                    lifetimeEarned: delta > 0
                        ? (0, drizzle_orm_1.sql) `${schema_1.loyaltyBalances.lifetimeEarned} + ${delta}`
                        : schema_1.loyaltyBalances.lifetimeEarned,
                    updatedAt: new Date(),
                },
            });
        });
        await this.cache.bumpCompanyVersion(companyId);
    }
    async getTopCustomers(companyId, limit = 10) {
        return this.cache.getOrSetVersioned(companyId, ['loyalty', 'top', String(limit)], () => this.db
            .select({
            customerId: schema_1.loyaltyBalances.customerId,
            points: schema_1.loyaltyBalances.points,
            lifetimeEarned: schema_1.loyaltyBalances.lifetimeEarned,
            firstName: schema_1.customers.firstName,
            lastName: schema_1.customers.lastName,
            email: schema_1.customers.billingEmail,
        })
            .from(schema_1.loyaltyBalances)
            .innerJoin(schema_1.customers, (0, drizzle_orm_1.eq)(schema_1.customers.id, schema_1.loyaltyBalances.customerId))
            .where((0, drizzle_orm_1.eq)(schema_1.loyaltyBalances.companyId, companyId))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.loyaltyBalances.points))
            .limit(Math.min(limit, 50)), { ttlSeconds: 120 });
    }
};
exports.LoyaltyService = LoyaltyService;
exports.LoyaltyService = LoyaltyService = LoyaltyService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, cache_service_1.CacheService])
], LoyaltyService);
//# sourceMappingURL=loyalty.service.js.map