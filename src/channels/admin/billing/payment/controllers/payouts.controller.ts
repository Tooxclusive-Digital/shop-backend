import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from 'src/channels/admin/common/guards/jwt-auth.guard';
import { CurrentUser } from 'src/channels/admin/common/decorator/current-user.decorator';
import { PaystackPayoutsService } from 'src/domains/billing/payment/services/paystack-payouts.service';
import { GetPayoutQueryDto, ListPayoutsQueryDto } from '../dto/payouts.dto';

@Controller('payouts')
@UseGuards(JwtAuthGuard)
export class PayoutsController extends BaseController {
  constructor(private readonly payouts: PaystackPayoutsService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['billing.payments.read'])
  list(@CurrentUser() user: User, @Query() query: ListPayoutsQueryDto) {
    return this.payouts.list(user.companyId, query);
  }

  // Declared before ':settlementId' so "pending" isn't parsed as a payout id.
  @Get('pending')
  @SetMetadata('permissions', ['billing.payments.read'])
  pending(@CurrentUser() user: User) {
    return this.payouts.pending(user.companyId);
  }

  // `date` is still accepted from older admin links; payouts are now looked
  // up by id alone.
  @Get(':settlementId')
  @SetMetadata('permissions', ['billing.payments.read'])
  get(
    @CurrentUser() user: User,
    @Param('settlementId', ParseIntPipe) settlementId: number,
    @Query() _query: GetPayoutQueryDto,
  ) {
    return this.payouts.get(user.companyId, settlementId);
  }
}
