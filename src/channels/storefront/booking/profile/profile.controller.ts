import { Controller, Get, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { BookingProfileService } from 'src/domains/booking/services/booking-profile.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';

@Controller('storefront-booking')
@UseGuards(StorefrontGuard)
export class StorefrontBookingProfileController extends BaseController {
  constructor(private readonly profile: BookingProfileService) {
    super();
  }

  // The team, opening hours and location a booking theme shows.
  @Get('profile')
  async getProfile(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    return this.profile.getStorefrontProfile(companyId, storeId);
  }
}
