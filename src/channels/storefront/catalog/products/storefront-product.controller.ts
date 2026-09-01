import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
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
    return mapProductsListToStorefront(products as any, currency);
  }

  @Get('storefront/:slug')
  @UseGuards(StorefrontGuard)
  async getProductBySlug(
    @CurrentCompanyId() companyId: string,
    @Param('slug') slug: string,
  ) {
    const product = await this.productsService.getProductWithRelationsBySlug(
      companyId,
      slug,
    );
    const storeId = (product as any)?.storeId as string | undefined;
    const currency = storeId
      ? await this.productsService.getStoreCurrency(storeId)
      : 'NGN';
    return mapProductToDetailResponse(product as any, currency);
  }

  @Get('storefront/:slug/bundle')
  @UseGuards(StorefrontGuard)
  async getBundleDetailBySlug(
    @CurrentCompanyId() companyId: string,
    @Param('slug') slug: string,
  ) {
    return this.bundleAvailabilityService.getBundleDetailBySlug(
      companyId,
      slug,
    );
  }

  @Get('storefront/collections/:slug')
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
    return collection;
  }

  @UseGuards(StorefrontGuard)
  @Get('storefront/collections/:slug/grouped')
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

    return {
      parent: result.parent,
      groups: result.groups.map((group) => ({
        category: group.category,
        products: group.products,
      })),
      exploreMore: result.exploreMore,
    };
  }
}
