import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { ProductQueryDto } from './dto/product-query.dto';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import {
  mapProductsListToStorefront,
  mapProductToDetailResponse,
} from 'src/domains/catalog/mappers/product.mapper';
import { applyBundleListingSummaries } from 'src/domains/catalog/mappers/bundle-listing.mapper';
import { SampleProductsInterceptor } from '../../common/interceptor/sample-content.interceptor';

@Controller('catalog/products')
@UseGuards(StorefrontGuard)
export class StorefrontProductsController extends BaseController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly bundleAvailabilityService: BundleAvailabilityService,
  ) {
    super();
  }

  @Get('storefront')
  @UseInterceptors(SampleProductsInterceptor)
  async listStorefrontProducts(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Query() query: ProductQueryDto,
  ) {
    const [products, currency] = await Promise.all([
      this.productsService.listProducts(companyId, storeId, {
        ...query,
        channel: 'storefront',
      }),
      this.productsService.getStoreCurrency(storeId),
    ]);
    // Bundles are priced and stocked from their items, not their own row.
    return this.bundleAvailabilityService.withBundleListingPrices(
      companyId,
      mapProductsListToStorefront(products as any, currency),
      currency,
    );
  }

  @Get('storefront/:slug')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async getProductBySlug(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
  ) {
    const product = await this.productsService.getProductWithRelationsBySlug(
      companyId,
      storeId,
      slug,
    );
    const currency = await this.productsService.getStoreCurrency(storeId);
    const detail = mapProductToDetailResponse(product as any, currency);
    if ((product as any)?.productType !== 'bundle') return detail;

    const [withBundlePrice] =
      await this.bundleAvailabilityService.withBundleListingPrices(
        companyId,
        [detail],
        currency,
      );
    return withBundlePrice;
  }

  @Get('storefront/:slug/bundle')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async getBundleDetailBySlug(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
  ) {
    return this.bundleAvailabilityService.getBundleDetailBySlug(
      companyId,
      storeId,
      slug,
    );
  }

  @Get('storefront/collections/:slug')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async listCollectionProducts(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
    @Query() query: ProductQueryDto,
  ) {
    const collection =
      await this.productsService.listCollectionProductsByCategorySlug(
        companyId,
        storeId,
        slug,
        query,
      );
    if (!collection?.products?.length) return collection;

    return {
      ...collection,
      products: await this.bundleAvailabilityService.withBundleListingPrices(
        companyId,
        collection.products,
        () => this.productsService.getStoreCurrency(storeId),
      ),
    };
  }

  @UseGuards(StorefrontGuard)
  @Get('storefront/collections/:slug/grouped')
  @UseInterceptors(SampleProductsInterceptor)
  async listProductsGroupedByCollectionSlug(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
    @Query() query: ProductQueryDto,
  ) {
    const result =
      await this.productsService.listProductsGroupedUnderParentCategorySlug(
        companyId,
        storeId,
        slug,
        query,
      );

    if (!result?.parent) {
      return {
        parent: null,
        groups: [],
        exploreMore: [],
      };
    }

    // One lookup for every group's bundles rather than one per group.
    const summaries = await this.bundleAvailabilityService.getListingSummaries(
      companyId,
      result.groups.flatMap((group) =>
        group.products.map((p: { id: string }) => String(p.id)),
      ),
    );
    const currency = summaries.size
      ? await this.productsService.getStoreCurrency(storeId)
      : 'NGN';

    return {
      parent: result.parent,
      groups: result.groups.map((group) => ({
        category: group.category,
        products: applyBundleListingSummaries(
          group.products,
          summaries,
          currency,
        ),
      })),
      exploreMore: result.exploreMore,
    };
  }
}
