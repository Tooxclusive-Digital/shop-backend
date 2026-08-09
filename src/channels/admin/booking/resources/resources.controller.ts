import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { BookingResourcesService } from 'src/domains/booking/services/booking-resources.service';
import { BookingAvailabilityService } from 'src/domains/booking/services/booking-availability.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import {
  CreateBookingResourceDto,
  UpdateBookingResourceDto,
  SetWeeklyHoursDto,
  CreateDateOverrideDto,
} from './dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class ResourcesController extends BaseController {
  constructor(
    private readonly resourcesService: BookingResourcesService,
    private readonly availabilityService: BookingAvailabilityService,
  ) {
    super();
  }

  // ----------------- Resources -----------------

  @Get('resources')
  @SetMetadata('permissions', ['bookings.resources.read'])
  async list(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.resourcesService.list(user.companyId, storeId);
  }

  @Get('resources/:resourceId')
  @SetMetadata('permissions', ['bookings.resources.read'])
  async getById(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
  ) {
    return this.resourcesService.getById(user.companyId, resourceId);
  }

  @Post('resources')
  @SetMetadata('permissions', ['bookings.resources.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateBookingResourceDto,
    @Ip() ip: string,
  ) {
    return this.resourcesService.create(user.companyId, dto, user, ip);
  }

  @Patch('resources/:resourceId')
  @SetMetadata('permissions', ['bookings.resources.update'])
  async update(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
    @Body() dto: UpdateBookingResourceDto,
    @Ip() ip: string,
  ) {
    return this.resourcesService.update(
      user.companyId,
      resourceId,
      dto,
      user,
      ip,
    );
  }

  @Delete('resources/:resourceId')
  @SetMetadata('permissions', ['bookings.resources.delete'])
  async delete(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
    @Ip() ip: string,
  ) {
    return this.resourcesService.delete(user.companyId, resourceId, user, ip);
  }

  // ----------------- Availability: weekly hours -----------------

  @Get('resources/:resourceId/weekly-hours')
  @SetMetadata('permissions', ['bookings.availability.read'])
  async getWeeklyHours(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
  ) {
    return this.availabilityService.getWeeklyHours(user.companyId, resourceId);
  }

  @Post('resources/:resourceId/weekly-hours')
  @SetMetadata('permissions', ['bookings.availability.update'])
  async setWeeklyHours(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
    @Body() dto: SetWeeklyHoursDto,
  ) {
    return this.availabilityService.setWeeklyHours(
      user.companyId,
      resourceId,
      dto,
    );
  }

  // ----------------- Availability: date overrides -----------------

  @Get('resources/:resourceId/date-overrides')
  @SetMetadata('permissions', ['bookings.availability.read'])
  async listDateOverrides(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
  ) {
    return this.availabilityService.listDateOverrides(
      user.companyId,
      resourceId,
    );
  }

  @Post('resources/:resourceId/date-overrides')
  @SetMetadata('permissions', ['bookings.availability.update'])
  async createDateOverride(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
    @Body() dto: CreateDateOverrideDto,
  ) {
    return this.availabilityService.createDateOverride(
      user.companyId,
      resourceId,
      dto,
    );
  }

  @Delete('resources/:resourceId/date-overrides/:overrideId')
  @SetMetadata('permissions', ['bookings.availability.update'])
  async deleteDateOverride(
    @CurrentUser() user: User,
    @Param('resourceId') resourceId: string,
    @Param('overrideId') overrideId: string,
  ) {
    return this.availabilityService.deleteDateOverride(
      user.companyId,
      resourceId,
      overrideId,
    );
  }
}
