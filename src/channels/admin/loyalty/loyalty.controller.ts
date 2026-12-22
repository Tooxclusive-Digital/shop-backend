import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Ip,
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
import { User } from 'src/domains/iam/types/user.type';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { OrderEditsService } from 'src/domains/commerce/orders/order-edits.service';
import {
  AdjustPointsDto,
  GetLedgerDto,
  RedeemPointsDto,
  UpsertLoyaltySettingsDto,
} from './dto/loyalty.dto';

/**
 * The POS reads the settings and a customer's balance at the till to
 * redeem points, so anyone who can use the till can read those two:
 * loyalty.read, or orders.read (the till's rule, admin's Point of Sale menu
 * item). POS checkout already redeems points for whoever rings up the
 * sale; staff were only blocked from seeing them (2026-11-18). Changing
 * points stays loyalty.manage.
 */
function assertCanReadAtTill(user: User) {
  const permissions = user.permissions ?? [];
  if (
    !permissions.includes('loyalty.read') &&
    !permissions.includes('orders.read')
  ) {
    throw new ForbiddenException(
      `You don't have permission to perform this action.`,
    );
  }
}

@Controller('admin/loyalty')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('loyaltyProgram')
export class LoyaltyController extends BaseController {
  constructor(
    private readonly loyalty: LoyaltyService,
    private readonly orderEdits: OrderEditsService,
  ) {
    super();
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  @Get('settings')
  getSettings(@CurrentUser() user: User) {
    assertCanReadAtTill(user);
    return this.loyalty.getSettings(user.companyId);
  }

  @Put('settings')
  @SetMetadata('permissions', ['loyalty.manage'])
  upsertSettings(
    @CurrentUser() user: User,
    @Body() dto: UpsertLoyaltySettingsDto,
  ) {
    return this.loyalty.upsertSettings(user.companyId, dto);
  }

  // ── Top customers leaderboard ─────────────────────────────────────────────

  @Get('top-customers')
  @SetMetadata('permissions', ['loyalty.read'])
  topCustomers(@CurrentUser() user: User) {
    return this.loyalty.getTopCustomers(user.companyId);
  }

  // ── Per-customer ──────────────────────────────────────────────────────────

  @Get('customers/:customerId/balance')
  getBalance(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
  ) {
    assertCanReadAtTill(user);
    return this.loyalty.getBalance(user.companyId, customerId);
  }

  @Get('customers/:customerId/ledger')
  @SetMetadata('permissions', ['loyalty.read'])
  getLedger(
    @CurrentUser() user: User,
    @Param('customerId') customerId: string,
    @Query() dto: GetLedgerDto,
  ) {
    return this.loyalty.getLedger(user.companyId, customerId, dto);
  }

  @Post('customers/:customerId/adjust')
  @SetMetadata('permissions', ['loyalty.manage'])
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
  @SetMetadata('permissions', ['loyalty.manage'])
  async redeemPoints(
    @CurrentUser() user: User,
    @Body() dto: RedeemPointsDto,
    @Ip() ip: string,
  ) {
    // Like any other discount: the invoice comes down with the order, in
    // one transaction, and it can't go below what's been paid.
    const { result } = await this.orderEdits.editWithinPaid(
      user.companyId,
      dto.orderId,
      user,
      (tx) =>
        this.loyalty.redeemPoints(
          user.companyId,
          dto.customerId,
          dto.orderId,
          dto.points,
          { userId: user.id, ip },
          { tx },
        ),
      { change: 'points' },
    );
    return result;
  }
}
