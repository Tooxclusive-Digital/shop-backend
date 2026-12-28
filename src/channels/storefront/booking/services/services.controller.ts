import {
  Controller,
  Get,
  NotFoundException,
  Param,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ServicesService } from 'src/domains/booking/services/services.service';
import { ServiceCategoriesService } from 'src/domains/booking/services/service-categories.service';
import { ServiceAddonsService } from 'src/domains/booking/services/service-addons.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { SampleServicesInterceptor } from '../../common/interceptor/sample-content.interceptor';

@Controller('storefront-services')
@UseGuards(StorefrontGuard)
export class StorefrontServicesController extends BaseController {
  constructor(
    private readonly servicesService: ServicesService,
    private readonly serviceCategories: ServiceCategoriesService,
    private readonly serviceAddons: ServiceAddonsService,
  ) {
    super();
  }

  // A store that doesn't take bookings shows no services, so a booking
  // theme's menu and service pages stay empty and hidden there.
  @Get()
  @UseInterceptors(SampleServicesInterceptor)
  async list(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    if (!(await this.servicesService.storeTakesBookings(companyId, storeId))) {
      return [];
    }
    return this.servicesService.list(companyId, storeId, { activeOnly: true });
  }

  // Storefront-safe: active categories only, with a count of how many
  // active services fall under each — lets the client skip rendering an
  // empty category heading without a second round trip.
  @Get('categories')
  @UseInterceptors(SampleServicesInterceptor)
  async listCategories(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    const categories = await this.serviceCategories.list(companyId, storeId);
    return categories.filter((c) => c.isActive);
  }

  // Store-wide optional charges (home service fee, transportation, etc.)
  // a guest can select on any booking form — see service-addons.schema.ts
  // for why these aren't tied to specific services.
  @Get('addons')
  @UseInterceptors(SampleServicesInterceptor)
  async listAddons(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    return this.serviceAddons.list(companyId, storeId, { activeOnly: true });
  }

  @Get(':slug')
  @UseInterceptors(SampleServicesInterceptor)
  async getBySlug(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
  ) {
    if (!(await this.servicesService.storeTakesBookings(companyId, storeId))) {
      throw new NotFoundException('Service not found');
    }
    // Active only, with its cover's URL and every photo, as in the list.
    return this.servicesService.getStorefrontBySlug(companyId, storeId, slug);
  }
}
