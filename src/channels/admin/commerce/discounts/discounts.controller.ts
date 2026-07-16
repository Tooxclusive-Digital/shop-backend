import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { User } from 'src/channels/admin/common/types/user.type';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import {
  CreateDiscountCodeDto,
  UpdateDiscountCodeDto,
  ListDiscountCodesDto,
  StoreScopedQueryDto,
} from './dto/discount-code.dto';

@Controller('discounts')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('discountCodes')
export class DiscountsController extends BaseController {
  constructor(private readonly discountCodes: DiscountCodesService) {
    super();
  }

  @Post()
  @SetMetadata('permissions', ['discounts.create'])
  create(@CurrentUser() user: User, @Body() dto: CreateDiscountCodeDto) {
    const { storeId, ...input } = dto;
    return this.discountCodes.create(user.companyId, storeId, input);
  }

  @Get()
  @SetMetadata('permissions', ['discounts.manage_view'])
  list(@CurrentUser() user: User, @Query() q: ListDiscountCodesDto) {
    return this.discountCodes.list(user.companyId, q.storeId, {
      status: q.status,
      search: q.search,
    });
  }

  @Get(':id')
  @SetMetadata('permissions', ['discounts.manage_view'])
  get(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() q: StoreScopedQueryDto,
  ) {
    return this.discountCodes.getByIdOrThrow(user.companyId, q.storeId, id);
  }

  @Patch(':id')
  @SetMetadata('permissions', ['discounts.update'])
  update(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() q: StoreScopedQueryDto,
    @Body() dto: UpdateDiscountCodeDto,
  ) {
    return this.discountCodes.update(user.companyId, q.storeId, id, dto);
  }

  @Delete(':id')
  @SetMetadata('permissions', ['discounts.delete'])
  delete(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() q: StoreScopedQueryDto,
  ) {
    return this.discountCodes.delete(user.companyId, q.storeId, id);
  }

  @Get(':id/redemptions')
  @SetMetadata('permissions', ['discounts.manage_view'])
  redemptions(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query() q: StoreScopedQueryDto,
  ) {
    return this.discountCodes.listRedemptions(user.companyId, q.storeId, id);
  }
}
