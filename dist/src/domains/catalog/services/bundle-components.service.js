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
exports.BundleComponentsService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const audit_service_1 = require("../../audit/audit.service");
let BundleComponentsService = class BundleComponentsService {
    constructor(db, auditService) {
        this.db = db;
        this.auditService = auditService;
    }
    async assertIsBundleProduct(companyId, bundleProductId) {
        const product = await this.db.query.products.findFirst({
            where: (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, bundleProductId)),
            columns: {
                id: true,
                productType: true,
                defaultImageId: true,
            },
        });
        if (!product)
            throw new common_1.NotFoundException('Product not found');
        if (product.productType !== 'bundle') {
            throw new common_1.BadRequestException('This product is not a bundle');
        }
        return product;
    }
    async getBundleComponents(companyId, bundleProductId) {
        await this.assertIsBundleProduct(companyId, bundleProductId);
        const [components, settings] = await Promise.all([
            this.db
                .select({
                id: schema_1.bundleComponents.id,
                componentProductId: schema_1.bundleComponents.componentProductId,
                quantity: schema_1.bundleComponents.quantity,
                sortOrder: schema_1.bundleComponents.sortOrder,
                productName: schema_1.products.name,
                productSlug: schema_1.products.slug,
                imageUrl: schema_1.productImages.url,
            })
                .from(schema_1.bundleComponents)
                .innerJoin(schema_1.products, (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.bundleComponents.componentProductId))
                .leftJoin(schema_1.productImages, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productImages.companyId, schema_1.products.companyId), (0, drizzle_orm_1.eq)(schema_1.productImages.id, schema_1.products.defaultImageId)))
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.bundleComponents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.bundleComponents.bundleProductId, bundleProductId)))
                .orderBy(schema_1.bundleComponents.sortOrder)
                .execute(),
            this.db.query.bundleSettings.findFirst({
                where: (0, drizzle_orm_1.eq)(schema_1.bundleSettings.bundleProductId, bundleProductId),
            }),
        ]);
        return {
            components,
            discountPercent: Number(settings?.discountPercent ?? 0),
        };
    }
    async setBundleComponents(companyId, bundleProductId, items, discountPercent, user, ip) {
        const bundleProduct = await this.assertIsBundleProduct(companyId, bundleProductId);
        if (items.length < 2) {
            throw new common_1.BadRequestException('A bundle needs at least 2 components');
        }
        if (!Number.isFinite(discountPercent) ||
            discountPercent < 0 ||
            discountPercent > 100) {
            throw new common_1.BadRequestException('Discount percent must be between 0 and 100');
        }
        const uniqueComponentIds = new Set(items.map((i) => i.componentProductId));
        if (uniqueComponentIds.size !== items.length) {
            throw new common_1.BadRequestException('A bundle cannot list the same component twice — increase its quantity instead.');
        }
        if (uniqueComponentIds.has(bundleProductId)) {
            throw new common_1.BadRequestException('A bundle cannot contain itself as a component.');
        }
        if (items.some((i) => !Number.isFinite(i.quantity) || i.quantity < 1)) {
            throw new common_1.BadRequestException('Component quantity must be at least 1');
        }
        const componentProducts = await this.db
            .select({
            id: schema_1.products.id,
            productType: schema_1.products.productType,
            defaultImageId: schema_1.products.defaultImageId,
        })
            .from(schema_1.products)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.inArray)(schema_1.products.id, Array.from(uniqueComponentIds))))
            .execute();
        if (componentProducts.length !== uniqueComponentIds.size) {
            throw new common_1.BadRequestException('One or more bundle components were not found for this company.');
        }
        if (componentProducts.some((p) => p.productType === 'bundle')) {
            throw new common_1.BadRequestException('A bundle cannot contain another bundle as a component.');
        }
        await this.db.transaction(async (tx) => {
            await tx
                .delete(schema_1.bundleComponents)
                .where((0, drizzle_orm_1.eq)(schema_1.bundleComponents.bundleProductId, bundleProductId))
                .execute();
            await tx
                .insert(schema_1.bundleComponents)
                .values(items.map((item, index) => ({
                companyId,
                bundleProductId,
                componentProductId: item.componentProductId,
                quantity: item.quantity,
                sortOrder: index,
            })))
                .execute();
            await tx
                .insert(schema_1.bundleSettings)
                .values({
                bundleProductId,
                discountPercent: String(discountPercent),
            })
                .onConflictDoUpdate({
                target: schema_1.bundleSettings.bundleProductId,
                set: {
                    discountPercent: String(discountPercent),
                    updatedAt: new Date(),
                },
            })
                .execute();
            if (!bundleProduct.defaultImageId) {
                const imageByProductId = new Map(componentProducts.map((p) => [p.id, p.defaultImageId]));
                const borrowedImageId = items
                    .map((i) => imageByProductId.get(i.componentProductId))
                    .find((imageId) => !!imageId);
                if (borrowedImageId) {
                    await tx
                        .update(schema_1.products)
                        .set({ defaultImageId: borrowedImageId, updatedAt: new Date() })
                        .where((0, drizzle_orm_1.eq)(schema_1.products.id, bundleProductId))
                        .execute();
                    await tx
                        .update(schema_1.productVariants)
                        .set({ imageId: borrowedImageId, updatedAt: new Date() })
                        .where((0, drizzle_orm_1.eq)(schema_1.productVariants.productId, bundleProductId))
                        .execute();
                }
            }
        });
        if (user && ip) {
            await this.auditService.logAction({
                action: 'update',
                entity: 'product',
                entityId: bundleProductId,
                userId: user.id,
                ipAddress: ip,
                details: 'Updated bundle components',
                changes: { companyId, bundleProductId, items, discountPercent },
            });
        }
        return this.getBundleComponents(companyId, bundleProductId);
    }
};
exports.BundleComponentsService = BundleComponentsService;
exports.BundleComponentsService = BundleComponentsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, audit_service_1.AuditService])
], BundleComponentsService);
//# sourceMappingURL=bundle-components.service.js.map