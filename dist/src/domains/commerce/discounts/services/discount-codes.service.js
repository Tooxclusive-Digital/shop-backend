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
exports.DiscountCodesService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
let DiscountCodesService = class DiscountCodesService {
    constructor(db) {
        this.db = db;
    }
    normalizeCode(code) {
        return code.trim().toUpperCase();
    }
    async create(companyId, storeId, input) {
        const code = this.normalizeCode(input.code);
        if (input.type !== 'free_shipping' && input.value == null) {
            throw new common_1.BadRequestException('value is required for percentage and fixed discount codes');
        }
        const [existing] = await this.db
            .select({ id: schema_1.discountCodes.id })
            .from(schema_1.discountCodes)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.code, code), (0, drizzle_orm_1.isNull)(schema_1.discountCodes.deletedAt)))
            .execute();
        if (existing) {
            throw new common_1.BadRequestException(`A discount code "${code}" already exists for this store`);
        }
        const [created] = await this.db
            .insert(schema_1.discountCodes)
            .values({
            companyId,
            storeId,
            code,
            description: input.description ?? null,
            type: input.type,
            value: input.value != null ? String(input.value) : null,
            currency: input.currency ?? 'NGN',
            minimumPurchaseAmount: input.minimumPurchaseAmount != null
                ? String(input.minimumPurchaseAmount)
                : null,
            maxDiscountAmount: input.maxDiscountAmount != null
                ? String(input.maxDiscountAmount)
                : null,
            usageLimitTotal: input.usageLimitTotal ?? null,
            usageLimitPerCustomer: input.usageLimitPerCustomer ?? 1,
            eligibility: input.eligibility ?? 'all',
            startsAt: input.startsAt ? new Date(input.startsAt) : null,
            endsAt: input.endsAt ? new Date(input.endsAt) : null,
            isActive: input.isActive ?? true,
        })
            .returning()
            .execute();
        return created;
    }
    async list(companyId, storeId, q) {
        const where = (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.storeId, storeId), (0, drizzle_orm_1.isNull)(schema_1.discountCodes.deletedAt), q?.status === 'active' ? (0, drizzle_orm_1.eq)(schema_1.discountCodes.isActive, true) : undefined, q?.status === 'inactive' ? (0, drizzle_orm_1.eq)(schema_1.discountCodes.isActive, false) : undefined);
        return this.db
            .select()
            .from(schema_1.discountCodes)
            .where(where)
            .orderBy((0, drizzle_orm_1.desc)(schema_1.discountCodes.createdAt))
            .execute();
    }
    async getByIdOrThrow(companyId, storeId, id) {
        const [row] = await this.db
            .select()
            .from(schema_1.discountCodes)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.id, id), (0, drizzle_orm_1.isNull)(schema_1.discountCodes.deletedAt)))
            .execute();
        if (!row)
            throw new common_1.BadRequestException('Discount code not found');
        return row;
    }
    async update(companyId, storeId, id, input) {
        await this.getByIdOrThrow(companyId, storeId, id);
        const [updated] = await this.db
            .update(schema_1.discountCodes)
            .set({
            ...(input.code != null && { code: this.normalizeCode(input.code) }),
            ...(input.description !== undefined && {
                description: input.description,
            }),
            ...(input.type != null && { type: input.type }),
            ...(input.value !== undefined && {
                value: input.value != null ? String(input.value) : null,
            }),
            ...(input.currency != null && { currency: input.currency }),
            ...(input.minimumPurchaseAmount !== undefined && {
                minimumPurchaseAmount: input.minimumPurchaseAmount != null
                    ? String(input.minimumPurchaseAmount)
                    : null,
            }),
            ...(input.maxDiscountAmount !== undefined && {
                maxDiscountAmount: input.maxDiscountAmount != null
                    ? String(input.maxDiscountAmount)
                    : null,
            }),
            ...(input.usageLimitTotal !== undefined && {
                usageLimitTotal: input.usageLimitTotal,
            }),
            ...(input.usageLimitPerCustomer != null && {
                usageLimitPerCustomer: input.usageLimitPerCustomer,
            }),
            ...(input.eligibility != null && { eligibility: input.eligibility }),
            ...(input.startsAt !== undefined && {
                startsAt: input.startsAt ? new Date(input.startsAt) : null,
            }),
            ...(input.endsAt !== undefined && {
                endsAt: input.endsAt ? new Date(input.endsAt) : null,
            }),
            ...(input.isActive != null && { isActive: input.isActive }),
            updatedAt: new Date(),
        })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.id, id)))
            .returning()
            .execute();
        return updated;
    }
    async delete(companyId, storeId, id) {
        await this.getByIdOrThrow(companyId, storeId, id);
        await this.db
            .update(schema_1.discountCodes)
            .set({ deletedAt: new Date(), isActive: false })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodes.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodes.id, id)))
            .execute();
        return { success: true };
    }
    async listRedemptions(companyId, storeId, id) {
        await this.getByIdOrThrow(companyId, storeId, id);
        return this.db
            .select()
            .from(schema_1.discountCodeRedemptions)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.discountCodeRedemptions.discountCodeId, id)))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.discountCodeRedemptions.redeemedAt))
            .execute();
    }
};
exports.DiscountCodesService = DiscountCodesService;
exports.DiscountCodesService = DiscountCodesService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object])
], DiscountCodesService);
//# sourceMappingURL=discount-codes.service.js.map