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
import { ServiceCategoriesService } from 'src/domains/booking/services/service-categories.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { CreateServiceCategoryDto, UpdateServiceCategoryDto } from './dto';

@Controller('booking')
@UseGuards(JwtAuthGuard)
export class ServiceCategoriesController extends BaseController {
  constructor(
    private readonly serviceCategoriesService: ServiceCategoriesService,
  ) {
    super();
  }

  @Get('service-categories')
  @SetMetadata('permissions', ['bookings.services.read'])
  async list(@CurrentUser() user: User, @Query('storeId') storeId: string) {
    return this.serviceCategoriesService.list(user.companyId, storeId);
  }

  @Post('service-categories')
  @SetMetadata('permissions', ['bookings.services.create'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateServiceCategoryDto,
    @Ip() ip: string,
  ) {
    return this.serviceCategoriesService.create(user.companyId, dto, user, ip);
  }

  @Patch('service-categories/:categoryId')
  @SetMetadata('permissions', ['bookings.services.update'])
  async update(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpdateServiceCategoryDto,
    @Ip() ip: string,
  ) {
    return this.serviceCategoriesService.update(
      user.companyId,
      categoryId,
      dto,
      user,
      ip,
    );
  }

  @Patch('service-categories/reorder')
  @SetMetadata('permissions', ['bookings.services.update'])
  async reorder(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Body() body: { items: { categoryId: string; sortOrder: number }[] },
  ) {
    return this.serviceCategoriesService.reorder(
      user.companyId,
      storeId,
      body.items ?? [],
    );
  }

  @Delete('service-categories/:categoryId')
  @SetMetadata('permissions', ['bookings.services.delete'])
  async delete(
    @CurrentUser() user: User,
    @Param('categoryId') categoryId: string,
    @Ip() ip: string,
  ) {
    return this.serviceCategoriesService.delete(
      user.companyId,
      categoryId,
      user,
      ip,
    );
  }
}
