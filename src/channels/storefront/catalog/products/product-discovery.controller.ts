import {
  Controller,
  Get,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductDiscoveryService } from 'src/domains/catalog/services/product-discovery.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { ProductQueryDto } from './dto';
import { mapProductsListToStorefront } from 'src/domains/catalog/mappers/product.mapper';
import { SampleProductsInterceptor } from '../../common/interceptor/sample-content.interceptor';

@Controller('storefront-products')
export class ProductsDiscoveryController extends BaseController {
  constructor(
    private readonly productDiscoveryService: ProductDiscoveryService,
    private readonly productsService: ProductsService,
    private readonly bundleAvailabilityService: BundleAvailabilityService,
  ) {
    super();
  }

  @Get('latest')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async latest(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Query() query: ProductQueryDto,
  ) {
    const [rows, currency] = await Promise.all([
      this.productDiscoveryService.listLatestStorefrontProducts(
        companyId,
        storeId,
        {
          limit: query.limit ?? 12,
          offset: query.offset ?? 0,
          search: query.search,
        },
      ),
      this.productsService.getStoreCurrency(storeId),
    ]);

    return this.bundleAvailabilityService.withBundleListingPrices(
      companyId,
      mapProductsListToStorefront(rows as any, currency),
      currency,
    );
  }

  @Get('on-sale')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async onSale(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Query() query: ProductQueryDto,
  ) {
    const [rows, currency] = await Promise.all([
      this.productDiscoveryService.listOnSaleStorefrontProducts(
        companyId,
        storeId,
        {
          limit: query.limit ?? 12,
          offset: query.offset ?? 0,
          search: query.search,
        },
      ),
      this.productsService.getStoreCurrency(storeId),
    ]);

    return this.bundleAvailabilityService.withBundleListingPrices(
      companyId,
      mapProductsListToStorefront(rows as any, currency),
      currency,
    );
  }

  @Get('best-sellers')
  @UseInterceptors(SampleProductsInterceptor)
  @UseGuards(StorefrontGuard)
  async bestSellers(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Query() query: ProductQueryDto & { windowDays?: number },
  ) {
    const [rows, currency] = await Promise.all([
      this.productDiscoveryService.listBestSellerStorefrontProducts(
        companyId,
        storeId,
        {
          limit: query.limit ?? 12,
          offset: query.offset ?? 0,
          windowDays: Number(query.windowDays ?? 30),
        },
      ),
      this.productsService.getStoreCurrency(storeId),
    ]);

    return this.bundleAvailabilityService.withBundleListingPrices(
      companyId,
      mapProductsListToStorefront(rows as any, currency),
      currency,
    );
  }
}
