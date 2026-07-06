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
exports.BundleAvailabilityService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const product_mapper_1 = require("../mappers/product.mapper");
const pricing_1 = require("../utils/pricing");
const to_cdn_url_1 = require("../../../infrastructure/cdn/to-cdn-url");
const inventory_availability_service_1 = require("../../commerce/inventory/services/inventory-availability.service");
let BundleAvailabilityService = class BundleAvailabilityService {
    constructor(db, inventoryAvailability) {
        this.db = db;
        this.inventoryAvailability = inventoryAvailability;
    }
    async resolveOnlineLocationId(companyId, storeId) {
        try {
            return await this.inventoryAvailability.getWarehouseLocationId(companyId, storeId);
        }
        catch {
            return null;
        }
    }
    async getAvailability(companyId, bundleProductIds) {
        if (bundleProductIds.length === 0)
            return {};
        const items = await this.db
            .select({
            bundleProductId: schema_1.bundleItems.bundleProductId,
            componentVariantId: schema_1.bundleItems.componentVariantId,
            quantity: schema_1.bundleItems.quantity,
        })
            .from(schema_1.bundleItems)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.bundleItems.companyId, companyId), (0, drizzle_orm_1.inArray)(schema_1.bundleItems.bundleProductId, bundleProductIds)))
            .execute();
        const result = Object.fromEntries(bundleProductIds.map((id) => [id, 0]));
        if (items.length === 0)
            return result;
        const componentVariantIds = Array.from(new Set(items.map((i) => i.componentVariantId)));
        const stockRows = await this.db
            .select({
            productVariantId: schema_1.inventoryItems.productVariantId,
            sellable: (0, drizzle_orm_1.sql) `sum(${schema_1.inventoryItems.available} - ${schema_1.inventoryItems.reserved} - ${schema_1.inventoryItems.safetyStock})`,
        })
            .from(schema_1.inventoryItems)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId), (0, drizzle_orm_1.inArray)(schema_1.inventoryItems.productVariantId, componentVariantIds)))
            .groupBy(schema_1.inventoryItems.productVariantId)
            .execute();
        const stockByVariant = new Map(stockRows.map((r) => [r.productVariantId, Number(r.sellable ?? 0)]));
        const itemsByBundle = new Map();
        for (const item of items) {
            const list = itemsByBundle.get(item.bundleProductId);
            if (list)
                list.push(item);
            else
                itemsByBundle.set(item.bundleProductId, [item]);
        }
        for (const bundleProductId of bundleProductIds) {
            const components = itemsByBundle.get(bundleProductId);
            if (!components?.length)
                continue;
            let available = Infinity;
            for (const c of components) {
                const stock = stockByVariant.get(c.componentVariantId) ?? 0;
                const possible = Math.max(0, Math.floor(stock / c.quantity));
                available = Math.min(available, possible);
            }
            result[bundleProductId] = available === Infinity ? 0 : available;
        }
        return result;
    }
    async getAvailabilityForOne(companyId, bundleProductId) {
        const map = await this.getAvailability(companyId, [bundleProductId]);
        return map[bundleProductId] ?? 0;
    }
    async attachVariantStock(companyId, onlineLocationId, productsWithVariants) {
        const variantIds = productsWithVariants.flatMap((p) => (p.variants ?? []).map((v) => v.id).filter(Boolean));
        if (!variantIds.length)
            return;
        const stockRows = await this.db
            .select({
            variantId: schema_1.inventoryItems.productVariantId,
            stock: (0, drizzle_orm_1.sql) `
          GREATEST(
            COALESCE(SUM(${schema_1.inventoryItems.available}), 0)
            - COALESCE(SUM(${schema_1.inventoryItems.reserved}), 0)
            - COALESCE(SUM(${schema_1.inventoryItems.safetyStock}), 0),
            0
          )
        `,
        })
            .from(schema_1.inventoryItems)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId), (0, drizzle_orm_1.inArray)(schema_1.inventoryItems.productVariantId, variantIds), onlineLocationId
            ? (0, drizzle_orm_1.eq)(schema_1.inventoryItems.locationId, onlineLocationId)
            : undefined))
            .groupBy(schema_1.inventoryItems.productVariantId)
            .execute();
        const stockByVariantId = new Map(stockRows.map((r) => [r.variantId, Number(r.stock ?? 0)]));
        for (const p of productsWithVariants) {
            for (const v of p.variants ?? []) {
                v.stock = stockByVariantId.get(v.id) ?? 0;
            }
        }
    }
    async getBundleDetailBySlug(companyId, slug) {
        const bundle = await this.db.query.products.findFirst({
            where: (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.slug, slug)),
            columns: { id: true },
        });
        if (!bundle)
            throw new common_1.NotFoundException('Bundle not found');
        return this.getBundleDetail(companyId, bundle.id);
    }
    async getBundleDetail(companyId, bundleProductId) {
        const bundle = await this.db.query.products.findFirst({
            where: (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, bundleProductId)),
            columns: {
                id: true,
                name: true,
                slug: true,
                productType: true,
                storeId: true,
            },
        });
        if (!bundle)
            throw new common_1.NotFoundException('Bundle not found');
        if (bundle.productType !== 'bundle') {
            throw new common_1.BadRequestException('This product is not a bundle');
        }
        const [componentRows, settings] = await Promise.all([
            this.db
                .select({
                componentProductId: schema_1.bundleComponents.componentProductId,
                quantity: schema_1.bundleComponents.quantity,
                sortOrder: schema_1.bundleComponents.sortOrder,
            })
                .from(schema_1.bundleComponents)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.bundleComponents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.bundleComponents.bundleProductId, bundleProductId)))
                .orderBy(schema_1.bundleComponents.sortOrder)
                .execute(),
            this.db.query.bundleSettings.findFirst({
                where: (0, drizzle_orm_1.eq)(schema_1.bundleSettings.bundleProductId, bundleProductId),
            }),
        ]);
        const discountPercent = Number(settings?.discountPercent ?? 0);
        if (!componentRows.length) {
            return {
                id: bundle.id,
                name: bundle.name,
                slug: bundle.slug,
                discountPercent,
                priceRange: { min: 0, max: 0 },
                valueTotal: 0,
                components: [],
            };
        }
        const componentProductIds = componentRows.map((r) => r.componentProductId);
        const componentProducts = (await this.db.query.products.findMany({
            where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) => qAnd(qEq(f.companyId, companyId), qInArray(f.id, componentProductIds)),
            with: {
                variants: { with: { image: true } },
                options: { with: { values: true } },
                defaultImage: true,
            },
        }));
        const onlineLocationId = await this.resolveOnlineLocationId(companyId, bundle.storeId);
        await this.attachVariantStock(companyId, onlineLocationId, componentProducts);
        const productById = new Map(componentProducts.map((p) => [p.id, p]));
        let minTotal = 0;
        let maxTotal = 0;
        const components = componentRows
            .map((row) => {
            const product = productById.get(row.componentProductId);
            if (!product)
                return null;
            const activeVariants = (product.variants ?? []).filter((v) => v.isActive !== false);
            const attributes = (0, product_mapper_1.mapProductAttributes)(product);
            const variations = activeVariants.map((v) => (0, product_mapper_1.mapVariantToWooLike)(v, product));
            const prices = activeVariants.map((v) => (0, pricing_1.getEffectivePrice)({
                regularPrice: v.regularPrice,
                salePrice: v.salePrice,
                saleStartAt: v.saleStartAt,
                saleEndAt: v.saleEndAt,
            }));
            const minPrice = prices.length ? Math.min(...prices) : 0;
            const maxPrice = prices.length ? Math.max(...prices) : 0;
            minTotal += minPrice * row.quantity;
            maxTotal += maxPrice * row.quantity;
            const img = product.defaultImage;
            return {
                componentProductId: product.id,
                name: product.name,
                slug: product.slug,
                image: img
                    ? { id: img.id, src: (0, to_cdn_url_1.toCdnUrl)(img.url), alt: img.altText ?? null }
                    : null,
                quantity: row.quantity,
                attributes,
                variations,
            };
        })
            .filter((c) => c !== null);
        const discountMultiplier = 1 - discountPercent / 100;
        return {
            id: bundle.id,
            name: bundle.name,
            slug: bundle.slug,
            discountPercent,
            priceRange: {
                min: Math.round(minTotal * discountMultiplier * 100) / 100,
                max: Math.round(maxTotal * discountMultiplier * 100) / 100,
            },
            valueTotal: Math.round(maxTotal * 100) / 100,
            components,
        };
    }
    async computeSelectionPrice(companyId, bundleProductId, selections) {
        const [componentRows, settings, variantRows] = await Promise.all([
            this.db
                .select({
                componentProductId: schema_1.bundleComponents.componentProductId,
                quantity: schema_1.bundleComponents.quantity,
            })
                .from(schema_1.bundleComponents)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.bundleComponents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.bundleComponents.bundleProductId, bundleProductId)))
                .execute(),
            this.db.query.bundleSettings.findFirst({
                where: (0, drizzle_orm_1.eq)(schema_1.bundleSettings.bundleProductId, bundleProductId),
            }),
            this.db.query.productVariants.findMany({
                where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) => qAnd(qEq(f.companyId, companyId), qInArray(f.id, selections.map((s) => s.variantId))),
            }),
        ]);
        this.assertSelectionsMatchComponents(componentRows, selections, variantRows);
        const quantityByComponent = new Map(componentRows.map((r) => [r.componentProductId, r.quantity]));
        const variantById = new Map(variantRows.map((v) => [v.id, v]));
        let total = 0;
        for (const sel of selections) {
            const variant = variantById.get(sel.variantId);
            const qty = quantityByComponent.get(sel.componentProductId) ?? 1;
            total +=
                (0, pricing_1.getEffectivePrice)({
                    regularPrice: variant.regularPrice,
                    salePrice: variant.salePrice,
                    saleStartAt: variant.saleStartAt,
                    saleEndAt: variant.saleEndAt,
                }) * qty;
        }
        const discountPercent = Number(settings?.discountPercent ?? 0);
        return Math.round(total * (1 - discountPercent / 100) * 100) / 100;
    }
    async assertSelectionAvailable(companyId, locationId, bundleProductId, selections, bundleQty) {
        const componentRows = await this.db
            .select({
            componentProductId: schema_1.bundleComponents.componentProductId,
            quantity: schema_1.bundleComponents.quantity,
        })
            .from(schema_1.bundleComponents)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.bundleComponents.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.bundleComponents.bundleProductId, bundleProductId)))
            .execute();
        const variantRows = await this.db.query.productVariants.findMany({
            where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) => qAnd(qEq(f.companyId, companyId), qInArray(f.id, selections.map((s) => s.variantId))),
        });
        this.assertSelectionsMatchComponents(componentRows, selections, variantRows);
        const quantityByComponent = new Map(componentRows.map((r) => [r.componentProductId, r.quantity]));
        const variantIds = selections.map((s) => s.variantId);
        const stockRows = await this.db
            .select({
            variantId: schema_1.inventoryItems.productVariantId,
            available: schema_1.inventoryItems.available,
            reserved: schema_1.inventoryItems.reserved,
            safetyStock: schema_1.inventoryItems.safetyStock,
        })
            .from(schema_1.inventoryItems)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryItems.locationId, locationId), (0, drizzle_orm_1.inArray)(schema_1.inventoryItems.productVariantId, variantIds)))
            .execute();
        const stockByVariant = new Map(stockRows.map((r) => [r.variantId, r]));
        for (const sel of selections) {
            const row = stockByVariant.get(sel.variantId);
            const sellable = Number(row?.available ?? 0) -
                Number(row?.reserved ?? 0) -
                Number(row?.safetyStock ?? 0);
            const componentQty = quantityByComponent.get(sel.componentProductId) ?? 1;
            const required = bundleQty * componentQty;
            if (sellable < required) {
                throw new common_1.BadRequestException('Insufficient stock for one or more bundle selections');
            }
        }
    }
    assertSelectionsMatchComponents(componentRows, selections, variantRows) {
        if (selections.length !== componentRows.length) {
            throw new common_1.BadRequestException('Selections must include exactly one variant per bundle component');
        }
        const requiredComponentIds = new Set(componentRows.map((r) => r.componentProductId));
        const selectedComponentIds = new Set(selections.map((s) => s.componentProductId));
        if (requiredComponentIds.size !== selectedComponentIds.size ||
            ![...requiredComponentIds].every((id) => selectedComponentIds.has(id))) {
            throw new common_1.BadRequestException('Selections must cover every bundle component exactly once');
        }
        const variantById = new Map(variantRows.map((v) => [v.id, v]));
        for (const sel of selections) {
            const variant = variantById.get(sel.variantId);
            if (!variant || variant.productId !== sel.componentProductId) {
                throw new common_1.BadRequestException('A selected variant does not belong to its stated component product');
            }
        }
    }
};
exports.BundleAvailabilityService = BundleAvailabilityService;
exports.BundleAvailabilityService = BundleAvailabilityService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, inventory_availability_service_1.InventoryAvailabilityService])
], BundleAvailabilityService);
//# sourceMappingURL=bundle-availability.service.js.map