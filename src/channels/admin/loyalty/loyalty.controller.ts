import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from '../common/types/user.type';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import {
  AdjustPointsDto,
  GetLedgerDto,
  RedeemPointsDto,
  UpsertLoyaltySettingsDto,
} from './dto/loyalty.dto';

@Controller('admin/loyalty')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('loyaltyProgram')
export class LoyaltyController extends BaseController {
  constructor(private readonly loyalty: LoyaltyService) {
    super();
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  @Get('settings')
  @SetMetadata('permissions', ['settings.read'])
  getSettings(@CurrentUser() user: User) {
    return this.loyalty.getSettings(user.companyId);
  }

  @Put('settings')
  @SetMetadata('permissions', ['customers.update'])
  upsertSettings(
    @CurrentUser() user: User,
    @Body() dto: UpsertLoyaltySettingsDto,
  ) {
    return this.loyalty.upsertSettings(user.companyId, dto);
  }

  // ── Top customers leaderboard ─────────────────────────────────────────────

  @Get('top-customers')
  @SetMetadata('permissions', ['customers.read'])
  topCustomers(@CurrentUser() user: User) {
    return this.loyalty.getTopCustomers(user.companyId);
  }

  // ── Per-customer ──────────────────────────────────────────────────────────

  @Get('customers/:customerId/balance')
  @SetMetadata('permissions', ['customers.read'])
  getBalance(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
  ) {
    return this.loyalty.getBalance(user.companyId, customerId);
  }

  @Get('customers/:customerId/ledger')
  @SetMetadata('permissions', ['customers.read'])
  getLedger(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Query() dto: GetLedgerDto,
  ) {
    return this.loyalty.getLedger(user.companyId, customerId, dto);
  }

  @Post('customers/:customerId/adjust')
  @SetMetadata('permissions', ['customers.update'])
  adjustPoints(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Body() dto: AdjustPointsDto,
  ) {
    return this.loyalty.adjustPoints(
      user.companyId,
      customerId,
      dto.delta,
      dto.note,
    );
  }

  // ── Redemption ────────────────────────────────────────────────────────────

  @Post('redeem')
  @SetMetadata('permissions', ['orders.update'])
  redeemPoints(@CurrentUser() user: User, @Body() dto: RedeemPointsDto) {
    return this.loyalty.redeemPoints(
      user.companyId,
      dto.customerId,
      dto.orderId,
      dto.points,
    );
  }
}
