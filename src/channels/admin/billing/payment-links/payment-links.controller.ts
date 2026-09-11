import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  SetMetadata,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PlanGuard } from '../../common/guards/plan.guard';
import { RequirePlanFeature } from '../../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import {
  CreatePaymentLinkDto,
  UpdatePaymentLinkDto,
} from './dto/payment-links.dto';

@Controller('payment-links')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('paymentLinks')
export class PaymentLinksController extends BaseController {
  constructor(private readonly paymentLinks: PaymentLinksService) {
    super();
  }

  @Post()
  @SetMetadata('permissions', ['orders.create'])
  create(@CurrentUser() user: User, @Body() dto: CreatePaymentLinkDto) {
    return this.paymentLinks.create(user.companyId, user.id, dto);
  }

  @Get()
  @SetMetadata('permissions', ['orders.read'])
  list(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    return this.paymentLinks.list(user.companyId, storeId);
  }

  @Get(':id')
  @SetMetadata('permissions', ['orders.read'])
  get(@CurrentUser() user: User, @Param('id') id: string) {
    return this.paymentLinks.getById(user.companyId, id);
  }

  @Get(':id/payments')
  @SetMetadata('permissions', ['orders.read'])
  getPayments(@CurrentUser() user: User, @Param('id') id: string) {
    return this.paymentLinks.getPayments(user.companyId, id);
  }

  @Patch(':id')
  @SetMetadata('permissions', ['orders.update'])
  update(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdatePaymentLinkDto,
  ) {
    return this.paymentLinks.update(user.companyId, id, dto);
  }

  @Delete(':id')
  @SetMetadata('permissions', ['orders.delete'])
  remove(@CurrentUser() user: User, @Param('id') id: string) {
    return this.paymentLinks.delete(user.companyId, id);
  }

  @Post('bank-transfer/finalize')
  @SetMetadata('permissions', ['payments.write'])
  finalizeBankTransfer(
    @CurrentUser() user: User,
    @Body() dto: { paymentId: string; reference?: string | null },
  ) {
    return this.paymentLinks.finalizeBankTransfer(user.companyId, user.id, dto);
  }
}
