import {
  Body,
  Controller,
  Get,
  Patch,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { BookingLocationsService } from 'src/domains/booking/services/booking-locations.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { UpsertBookingLocationDto } from './dto/upsert-booking-location.dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class BookingLocationsController extends BaseController {
  constructor(private readonly locations: BookingLocationsService) {
    super();
  }

  @Get('locations')
  @SetMetadata('permissions', ['bookings.services.read'])
  async get(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.locations.get(user.companyId, storeId);
  }

  /**
   * Patch rather than Put: a merchant correcting a postcode should not
   * have to resubmit the whole address, and Patch is what the rest of
   * the admin channel uses.
   */
  @Patch('locations')
  @SetMetadata('permissions', ['bookings.services.update'])
  async upsert(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() dto: UpsertBookingLocationDto,
  ) {
    return this.locations.upsert(user.companyId, storeId, dto);
  }
}
