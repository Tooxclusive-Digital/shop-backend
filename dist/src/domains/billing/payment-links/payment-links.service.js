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
exports.PaymentLinksService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const nanoid_1 = require("nanoid");
let PaymentLinksService = class PaymentLinksService {
    constructor(db) {
        this.db = db;
    }
    async create(companyId, userId, dto) {
        if (!dto.storeId)
            throw new common_1.BadRequestException('storeId is required');
        const token = (0, nanoid_1.nanoid)(12);
        const [link] = await this.db
            .insert(schema_1.paymentLinks)
            .values({
            companyId,
            storeId: dto.storeId,
            token,
            title: dto.title,
            description: dto.description,
            currency: dto.currency,
            amountMinor: dto.amountMinor,
            maxUses: dto.maxUses ?? null,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            createdByUserId: userId,
        })
            .returning();
        return link;
    }
    async list(companyId, storeId) {
        return this.db
            .select()
            .from(schema_1.paymentLinks)
            .where(storeId
            ? (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentLinks.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.paymentLinks.storeId, storeId))
            : (0, drizzle_orm_1.eq)(schema_1.paymentLinks.companyId, companyId))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.paymentLinks.createdAt));
    }
    async getById(companyId, id) {
        const [link] = await this.db
            .select()
            .from(schema_1.paymentLinks)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, id), (0, drizzle_orm_1.eq)(schema_1.paymentLinks.companyId, companyId)));
        if (!link)
            throw new common_1.NotFoundException('Payment link not found');
        return link;
    }
    async getByToken(token) {
        const [link] = await this.db
            .select()
            .from(schema_1.paymentLinks)
            .where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.token, token));
        if (!link)
            throw new common_1.NotFoundException('Payment link not found');
        if (link.status !== 'active') {
            throw new common_1.ForbiddenException('This payment link is no longer active');
        }
        if (link.expiresAt && link.expiresAt < new Date()) {
            throw new common_1.ForbiddenException('This payment link has expired');
        }
        if (link.maxUses !== null && link.usedCount >= link.maxUses) {
            throw new common_1.ForbiddenException('This payment link has reached its usage limit');
        }
        return link;
    }
    async getByIdRaw(id) {
        const [link] = await this.db
            .select()
            .from(schema_1.paymentLinks)
            .where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, id));
        return link ?? null;
    }
    async update(companyId, id, dto) {
        const link = await this.getById(companyId, id);
        const [updated] = await this.db
            .update(schema_1.paymentLinks)
            .set({
            ...(dto.title !== undefined && { title: dto.title }),
            ...(dto.description !== undefined && { description: dto.description }),
            ...(dto.status !== undefined && { status: dto.status }),
            ...(dto.maxUses !== undefined && { maxUses: dto.maxUses }),
            ...('expiresAt' in dto && {
                expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            }),
            updatedAt: new Date(),
        })
            .where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, link.id))
            .returning();
        return updated;
    }
    async delete(companyId, id) {
        const link = await this.getById(companyId, id);
        await this.db.delete(schema_1.paymentLinks).where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, link.id));
    }
    async incrementUsed(id) {
        await this.db
            .update(schema_1.paymentLinks)
            .set({ usedCount: (0, drizzle_orm_1.sql) `${schema_1.paymentLinks.usedCount} + 1` })
            .where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, id));
    }
    async recordPayment(params) {
        await this.db.transaction(async (tx) => {
            const [existing] = await tx
                .select({ id: schema_1.payments.id })
                .from(schema_1.payments)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.payments.companyId, params.companyId), (0, drizzle_orm_1.eq)(schema_1.payments.providerRef, params.providerRef)))
                .limit(1);
            if (existing)
                return;
            await tx.insert(schema_1.payments).values({
                companyId: params.companyId,
                storeId: params.storeId,
                method: 'gateway',
                status: 'succeeded',
                provider: 'paystack',
                providerRef: params.providerRef,
                providerEventId: params.providerEventId ?? null,
                currency: params.currency,
                amountMinor: params.amountMinor,
                receivedAt: params.paidAt ? new Date(params.paidAt) : new Date(),
                confirmedAt: new Date(),
                meta: {
                    paymentLinkId: params.linkId,
                    email: params.email ?? null,
                    ...(params.meta ?? {}),
                },
            });
            await tx
                .update(schema_1.paymentLinks)
                .set({ usedCount: (0, drizzle_orm_1.sql) `${schema_1.paymentLinks.usedCount} + 1` })
                .where((0, drizzle_orm_1.eq)(schema_1.paymentLinks.id, params.linkId));
        });
    }
};
exports.PaymentLinksService = PaymentLinksService;
exports.PaymentLinksService = PaymentLinksService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object])
], PaymentLinksService);
//# sourceMappingURL=payment-links.service.js.map