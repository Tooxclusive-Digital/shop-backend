import {
  Controller,
  Get,
  NotFoundException,
  Param,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { ServicesService } from 'src/domains/booking/services/services.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';

@Controller('storefront-services')
@UseGuards(StorefrontGuard)
export class StorefrontServicesController extends BaseController {
  constructor(private readonly servicesService: ServicesService) {
    super();
  }

  @Get()
  async list(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    return this.servicesService.list(companyId, storeId, { activeOnly: true });
  }

  @Get(':slug')
  async getBySlug(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
  ) {
    const service = await this.servicesService.getBySlug(
      companyId,
      storeId,
      slug,
    );

    if (!service.isActive) {
      throw new NotFoundException('Service not found');
    }

    return service;
  }
}
