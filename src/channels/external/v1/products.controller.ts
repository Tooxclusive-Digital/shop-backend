import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { ExternalProductQueryDto } from './dto/external-product-query.dto';
import { sliceCursorPage } from 'src/infrastructure/pagination/cursor';
import {
  mapProductsListToStorefront,
  mapProductToDetailResponse,
} from 'src/domains/catalog/mappers/product.mapper';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { ApiConsumptionGuard } from '../common/guards/api-consumption.guard';
import {
  KeyCompanyId,
  KeyStoreId,
} from '../common/decorators/api-key-context.decorator';

@ApiTags('Products')
@ApiSecurity('api-key')
@Controller('v1/products')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard, ApiConsumptionGuard)
@Throttle({ default: { ttl: seconds(60), limit: 60 } })
@ApiScopes('products:read')
export class ExternalProductsController extends BaseController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly bundleAvailabilityService: BundleAvailabilityService,
  ) {
    super();
  }

  @Get()
  @ApiOperation({
    summary: 'List/search products',
    description:
      'Requires scope products:read. Supports search via query. ' +
      'Cursor-paginated: pass nextCursor from the previous response.',
  })
  async list(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Query() query: ExternalProductQueryDto,
  ) {
    const [rows, currency] = await Promise.all([
      this.productsService.listProducts(companyId, storeId, {
        ...query,
        keyset: true,
      }),
      this.productsService.getStoreCurrency(storeId),
    ]);
    const { data, nextCursor } = sliceCursorPage(
      rows as any[],
      Number(query.limit ?? 50),
    );
    return {
      // Bundles are priced and stocked from their items, not their own row.
      data: await this.bundleAvailabilityService.withBundleListingPrices(
        companyId,
        mapProductsListToStorefront(data as any, currency),
        currency,
      ),
      nextCursor,
    };
  }

  @Get('category/:slug')
  @ApiOperation({ summary: 'List products in a category (by category slug)' })
  async listByCategory(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Param('slug') slug: string,
    @Query() query: ExternalProductQueryDto,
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

  @Get(':slug')
  @ApiOperation({
    summary: 'Product detail (by product slug)',
    description: 'Includes variants, options, images, and pricing.',
  })
  async detail(@KeyCompanyId() companyId: string, @Param('slug') slug: string) {
    const product = await this.productsService.getProductWithRelationsBySlug(
      companyId,
      slug,
    );
    const productStoreId = (product as any)?.storeId as string | undefined;
    const currency = productStoreId
      ? await this.productsService.getStoreCurrency(productStoreId)
      : 'NGN';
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
}
