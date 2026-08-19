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
import { ServiceAddonsService } from 'src/domains/booking/services/service-addons.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { CreateServiceAddonDto, UpdateServiceAddonDto } from './dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class ServiceAddonsController extends BaseController {
  constructor(private readonly serviceAddonsService: ServiceAddonsService) {
    super();
  }

  @Get('service-addons')
  @SetMetadata('permissions', ['bookings.services.read'])
  async list(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.serviceAddonsService.list(user.companyId, storeId);
  }

  @Post('service-addons')
  @SetMetadata('permissions', ['bookings.services.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateServiceAddonDto,
    @Ip() ip: string,
  ) {
    return this.serviceAddonsService.create(user.companyId, dto, user, ip);
  }

  @Patch('service-addons/:addonId')
  @SetMetadata('permissions', ['bookings.services.update'])
  async update(
    @CurrentUser() user: User,
    @Param('addonId') addonId: string,
    @Body() dto: UpdateServiceAddonDto,
    @Ip() ip: string,
  ) {
    return this.serviceAddonsService.update(
      user.companyId,
      addonId,
      dto,
      user,
      ip,
    );
  }

  @Patch('service-addons/reorder')
  @SetMetadata('permissions', ['bookings.services.update'])
  async reorder(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() body: { items: { addonId: string; sortOrder: number }[] },
  ) {
    return this.serviceAddonsService.reorder(
      user.companyId,
      storeId,
      body.items ?? [],
    );
  }

  @Delete('service-addons/:addonId')
  @SetMetadata('permissions', ['bookings.services.delete'])
  async delete(
    @CurrentUser() user: User,
    @Param('addonId') addonId: string,
    @Ip() ip: string,
  ) {
    return this.serviceAddonsService.delete(user.companyId, addonId, user, ip);
  }
}
