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
import { ServicesService } from 'src/domains/booking/services/services.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { CreateServiceDto, UpdateServiceDto } from './dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class ServicesController extends BaseController {
  constructor(private readonly servicesService: ServicesService) {
    super();
  }

  @Get('services')
  @SetMetadata('permissions', ['bookings.services.read'])
  async list(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('categoryId') categoryId?: string,
  ) {
    return this.servicesService.list(user.companyId, storeId, { categoryId });
  }

  @Get('services/:serviceId')
  @SetMetadata('permissions', ['bookings.services.read'])
  async getById(
    @CurrentUser() user: User,
    @Param('serviceId') serviceId: string,
  ) {
    return this.servicesService.getById(user.companyId, serviceId);
  }

  @Post('services')
  @SetMetadata('permissions', ['bookings.services.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateServiceDto,
    @Ip() ip: string,
  ) {
    return this.servicesService.create(user.companyId, dto, user, ip);
  }

  @Patch('services/:serviceId')
  @SetMetadata('permissions', ['bookings.services.update'])
  async update(
    @CurrentUser() user: User,
    @Param('serviceId') serviceId: string,
    @Body() dto: UpdateServiceDto,
    @Ip() ip: string,
  ) {
    return this.servicesService.update(
      user.companyId,
      serviceId,
      dto,
      user,
      ip,
    );
  }

  @Delete('services/:serviceId')
  @SetMetadata('permissions', ['bookings.services.delete'])
  async delete(
    @CurrentUser() user: User,
    @Param('serviceId') serviceId: string,
    @Ip() ip: string,
  ) {
    return this.servicesService.delete(user.companyId, serviceId, user, ip);
  }
}
