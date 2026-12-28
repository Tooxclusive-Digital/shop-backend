import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ProductLinkType } from 'src/infrastructure/drizzle/schema';
import { LinkedProductsService } from 'src/domains/catalog/services/linked-products.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { applyBundleListingSummaries } from 'src/domains/catalog/mappers/bundle-listing.mapper';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { SampleProductsInterceptor } from '../../common/interceptor/sample-content.interceptor';

@Controller('catalog')
@UseGuards(StorefrontGuard)
export class LinkedProductsController extends BaseController {
  constructor(
    private readonly linkedProductsService: LinkedProductsService,
    private readonly bundleAvailabilityService: BundleAvailabilityService,
  ) {
    super();
  }

  // ----------------- Storefront -----------------
  @Get('links/storefront/:productId')
  @UseInterceptors(SampleProductsInterceptor)
  async GetStoreFrontLinkedProducts(
    @CurrentCompanyId() companyId: string,
    @Param('productId') productId: string,
    @Query('linkType') linkType?: ProductLinkType,
  ) {
    const linked = await this.linkedProductsService.getLinkedProducts(
      companyId,
      productId,
      linkType,
    );
    const summaries = await this.bundleAvailabilityService.getListingSummaries(
      companyId,
      linked.map((p) => String(p!.id)),
    );
    // Linked cards carry plain-number prices ("8500 - 35000"), so bundles
    // are written the same way.
    return applyBundleListingSummaries(
      linked as { id: string }[],
      summaries,
      'NGN',
      (min, max) => (min === max ? `${min}` : `${min} - ${max}`),
    );
  }
}
