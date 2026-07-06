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
exports.ShippingOptionsService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const cache_service_1 = require("../../../../infrastructure/cache/cache.service");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
const company_settings_service_1 = require("../../../company-settings/company-settings.service");
let ShippingOptionsService = class ShippingOptionsService {
    constructor(db, cache, companySettings) {
        this.db = db;
        this.cache = cache;
        this.companySettings = companySettings;
    }
    async list(companyId, storeId) {
        return this.cache.getOrSetVersioned(companyId, ['shipping', 'options', 'v1', storeId], async () => {
            return this.db
                .select()
                .from(schema_1.shippingOptions)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.storeId, storeId)))
                .orderBy((0, drizzle_orm_1.asc)(schema_1.shippingOptions.sortOrder), (0, drizzle_orm_1.asc)(schema_1.shippingOptions.createdAt))
                .execute();
        });
    }
    async listForState(companyId, storeId, state) {
        return this.cache.getOrSetVersioned(companyId, ['shipping', 'options', 'storefront', 'v1', storeId, state ?? '__all__'], async () => {
            const baseWhere = (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.storeId, storeId), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.isActive, true));
            if (!state) {
                return this.db
                    .select()
                    .from(schema_1.shippingOptions)
                    .where(baseWhere)
                    .orderBy((0, drizzle_orm_1.asc)(schema_1.shippingOptions.sortOrder))
                    .execute();
            }
            return this.db
                .select()
                .from(schema_1.shippingOptions)
                .where((0, drizzle_orm_1.and)(baseWhere, (0, drizzle_orm_1.sql) `${schema_1.shippingOptions.states} = '[]'::jsonb OR ${schema_1.shippingOptions.states} @> ${JSON.stringify([state])}::jsonb`))
                .orderBy((0, drizzle_orm_1.asc)(schema_1.shippingOptions.sortOrder))
                .execute();
        });
    }
    async getById(id, companyId) {
        const [option] = await this.db
            .select()
            .from(schema_1.shippingOptions)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.id, id), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId)))
            .limit(1)
            .execute();
        if (!option)
            throw new common_1.NotFoundException('Shipping option not found');
        return option;
    }
    async create(companyId, storeId, dto) {
        const [option] = await this.db
            .insert(schema_1.shippingOptions)
            .values({
            companyId,
            storeId,
            name: dto.name,
            states: dto.states ?? [],
            price: dto.price != null ? String(dto.price) : '0',
            isActive: dto.isActive ?? true,
            sortOrder: dto.sortOrder ?? 0,
        })
            .returning()
            .execute();
        await this.cache.bumpCompanyVersion(companyId);
        await this.companySettings.markOnboardingStep(companyId, 'shipping_setup_complete', true);
        return option;
    }
    async update(id, companyId, dto) {
        await this.getById(id, companyId);
        const patch = { updatedAt: new Date() };
        if (dto.name !== undefined)
            patch.name = dto.name;
        if (dto.states !== undefined)
            patch.states = dto.states;
        if (dto.price !== undefined)
            patch.price = String(dto.price);
        if (dto.isActive !== undefined)
            patch.isActive = dto.isActive;
        if (dto.sortOrder !== undefined)
            patch.sortOrder = dto.sortOrder;
        const [updated] = await this.db
            .update(schema_1.shippingOptions)
            .set(patch)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.id, id), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId)))
            .returning()
            .execute();
        await this.cache.bumpCompanyVersion(companyId);
        return updated;
    }
    async remove(id, companyId) {
        await this.getById(id, companyId);
        await this.db
            .delete(schema_1.shippingOptions)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.id, id), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId)))
            .execute();
        await this.cache.bumpCompanyVersion(companyId);
        return { ok: true };
    }
    async toggle(id, companyId) {
        const existing = await this.getById(id, companyId);
        const [updated] = await this.db
            .update(schema_1.shippingOptions)
            .set({
            isActive: !existing.isActive,
            updatedAt: new Date(),
        })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.shippingOptions.id, id), (0, drizzle_orm_1.eq)(schema_1.shippingOptions.companyId, companyId)))
            .returning()
            .execute();
        await this.cache.bumpCompanyVersion(companyId);
        return updated;
    }
};
exports.ShippingOptionsService = ShippingOptionsService;
exports.ShippingOptionsService = ShippingOptionsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, cache_service_1.CacheService,
        company_settings_service_1.CompanySettingsService])
], ShippingOptionsService);
//# sourceMappingURL=shipping-options.service.js.map