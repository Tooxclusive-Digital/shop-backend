import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  SetMetadata,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import { ListAbandonedCartsDto } from './dto/list-abandoned-carts.dto';

@Controller('admin/abandoned-carts')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('abandonedCarts')
export class AbandonedCartsController extends BaseController {
  constructor(private readonly abandonedCart: AbandonedCartService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['orders.read'])
  list(@CurrentUser() user: User, @Query() dto: ListAbandonedCartsDto) {
    return this.abandonedCart.listAbandonedCarts(user.companyId, dto);
  }

  @Get(':id')
  @SetMetadata('permissions', ['orders.read'])
  detail(@CurrentUser() user: User, @Param('id') id: string) {
    return this.abandonedCart.getAbandonedCart(user.companyId, id);
  }

  @Post(':id/send-recovery')
  @SetMetadata('permissions', ['orders.update'])
  sendRecovery(@CurrentUser() user: User, @Param('id') id: string) {
    return this.abandonedCart.sendRecovery(user.companyId, id);
  }
}
