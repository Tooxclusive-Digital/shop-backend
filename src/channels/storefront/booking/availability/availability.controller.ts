import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { AvailabilitySlotsService } from 'src/domains/booking/services/availability-slots.service';
import { ServicesService } from 'src/domains/booking/services/services.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { SampleServicesInterceptor } from '../../common/interceptor/sample-content.interceptor';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

@Controller('storefront-services')
@UseGuards(StorefrontGuard)
export class StorefrontAvailabilityController extends BaseController {
  constructor(
    private readonly availabilityService: AvailabilitySlotsService,
    private readonly servicesService: ServicesService,
  ) {
    super();
  }

  @Get(':slug/availability')
  @UseInterceptors(SampleServicesInterceptor)
  async getAvailability(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('slug') slug: string,
    @Query('date') date: string,
  ) {
    if (!date || !DATE_RE.test(date)) {
      throw new BadRequestException(
        'date query param is required, format YYYY-MM-DD',
      );
    }

    const service = await this.servicesService.getBySlug(
      companyId,
      storeId,
      slug,
    );
    if (!service.isActive) throw new NotFoundException('Service not found');

    return this.availabilityService.getAvailableSlots(
      companyId,
      storeId,
      service.id,
      date,
    );
  }
}
