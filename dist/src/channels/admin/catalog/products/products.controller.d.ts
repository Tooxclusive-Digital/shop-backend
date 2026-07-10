import { User } from "../../common/types/user.type";
import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { ProductsService } from "../../../../domains/catalog/services/products.service";
import { ProductQueryDto } from './dto/product-query.dto';
import { CreateProductDto, UpdateProductDto } from './dto';
import { ProductsReportService } from "../../../../domains/catalog/reports/products-report.service";
import { BundleComponentsService } from "../../../../domains/catalog/services/bundle-components.service";
import { UpdateBundleComponentsDto } from './dto/update-bundle-components.dto';
import { PlanGuard } from '../../common/guards/plan.guard';
import { ProductContentGenerationService } from "../../../../domains/catalog/services/product-content-generation.service";
import { GenerateProductContentDto } from "../../../../domains/catalog/dtos/products/generate-product-content.dto";
export declare class ProductsController extends BaseController {
    private readonly productsService;
    private readonly productsReportService;
    private readonly bundleComponentsService;
    private readonly planGuard;
    private readonly productContentGeneration;
    constructor(productsService: ProductsService, productsReportService: ProductsReportService, bundleComponentsService: BundleComponentsService, planGuard: PlanGuard, productContentGeneration: ProductContentGenerationService);
    listProductsAdmin(user: User, query: ProductQueryDto): Promise<{
        items: any[];
        total: number;
        limit: number;
        offset: number;
    }>;
    listProducts(user: User, query: ProductQueryDto): Promise<{
        id: any;
        name: any;
        createdAt: any;
        status: any;
        slug: any;
        imageUrl: any;
        productType: any;
        stock: number;
        regular_price: string | null;
        sale_price: string | null;
        on_sale: boolean;
        price: string;
        price_html: string;
        minPrice: number | null;
        maxPrice: number | null;
        minSalePrice: number | null;
        maxSalePrice: number | null;
        categories: {
            id: string;
            name: string;
        }[];
        ratingCount: number;
        averageRating: number;
    }[]>;
    getProduct(user: User, productId: string): Promise<import("src/domains/catalog/mappers/product.mapper").ProductDetailResponse>;
    getProductWithRelations(user: User, productId: string): Promise<import("src/domains/catalog/mappers/product.mapper").ProductDetailResponse>;
    getProductForEdit(user: User, productId: string): Promise<{
        id: any;
        name: any;
        description: any;
        status: any;
        productType: any;
        moq: any;
        bundleItems: {
            componentVariantId: string;
            quantity: number;
            sortOrder: number;
            productName: string;
            variantTitle: string | null;
            sku: string | null;
            regularPrice: string;
        }[];
        images: {
            id: any;
            url: any;
        }[];
        defaultImageIndex: number;
        seoTitle: any;
        seoDescription: any;
        metadata: Record<string, any>;
        categoryIds: string[];
        links: Partial<Record<"related" | "upsell" | "cross_sell" | "accessory", string[]>>;
        createdAt: any;
        updatedAt: any;
        sku: any;
        barcode: any;
        regularPrice: any;
        salePrice: any;
        stockQuantity: number | null;
        lowStockThreshold: number | null;
        weight: any;
        length: any;
        width: any;
        height: any;
    }>;
    generateContent(user: User, dto: GenerateProductContentDto): Promise<import("src/domains/catalog/services/product-content-generation.service").GeneratedProductContent>;
    createProduct(user: User, dto: CreateProductDto, ip: string): Promise<import("src/domains/catalog/mappers/product.mapper").ProductDetailResponse>;
    updateProduct(user: User, productId: string, dto: UpdateProductDto, ip: string): Promise<import("src/domains/catalog/mappers/product.mapper").ProductDetailResponse>;
    getBundleComponents(user: User, productId: string): Promise<{
        components: ({
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        })[];
        discountPercent: number;
    }>;
    updateBundleComponents(user: User, productId: string, dto: UpdateBundleComponentsDto, ip: string): Promise<{
        components: ({
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        })[];
        discountPercent: number;
    }>;
    deleteProduct(user: User, productId: string, ip: string): Promise<{
        success: boolean;
    }>;
    exportProducts(user: User, format?: 'csv' | 'excel', storeId?: string, status?: 'active' | 'draft' | 'archived', includeMetaJson?: string): Promise<{
        url: {
            key: string;
            url: string;
        } | null;
    }>;
}
