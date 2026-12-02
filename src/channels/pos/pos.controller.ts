import {
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
  Body,
  Headers,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../admin/common/guards/jwt-auth.guard';
import { PlanGuard } from '../admin/common/guards/plan.guard';
import { RequirePlanFeature } from '../admin/common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../admin/common/decorator/current-user.decorator';
import { POSService } from 'src/domains/commerce/orders/pos.service';
import { POSCheckoutDto } from './dto/pos-checkout.dto';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';

/**
 * POS channel — the mobile till and the admin web till's own POS surface
 * both hit this. Moved out of the admin orders controller
 * (2026-09-24, see docs/pos-gaps/offline-mode.md) so offline-sync work
 * has a dedicated home to grow into rather than tangling into
 * orders.controller.ts. Everything POS shares with the admin app itself
 * (orders, customers, catalog, taxes, subscriptions) is unchanged and
 * still lives in the admin channel — this only carries what's genuinely
 * POS-only today.
 *
 * Routes are still under /orders/pos-checkout and /orders/pos-tax
 * (@Controller('orders') below, not 'pos') — both existing clients
 * (admin web till, mobile POS app) already call those exact paths, and
 * this move is meant to be purely internal. A future breaking rename to
 * /pos/* is a separate, deliberate decision, not a side effect of this
 * reorg.
 */
@Controller('orders')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('pos')
export class POSController extends BaseController {
  constructor(
    private readonly posService: POSService,
    private readonly locationAccess: LocationAccessService,
    private readonly bundles: BundleAvailabilityService,
  ) {
    super();
  }

  @Post('pos-checkout')
  async checkout(
    @CurrentUser() user: User,
    @Body() dto: POSCheckoutDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    // Sells only from one of the cashier's locations.
    await this.locationAccess.assertCanActAt(
      user,
      userAgent,
      dto.originInventoryLocationId,
    );
    return this.posService.checkout(user.companyId, dto, user);
  }

  // A bundle's items and the options each offers, with stock counted at
  // the till's shop, for the till's bundle picker.
  @Get('pos-bundle')
  async getPosBundle(
    @CurrentUser() user: User,
    @Query('bundleProductId') bundleProductId: string,
    @Query('locationId') locationId?: string,
  ) {
    return this.bundles.getBundleDetail(user.companyId, bundleProductId, {
      locationIds: locationId ? [locationId] : undefined,
    });
  }

  // The real tax the till will actually apply for this store (store-
  // specific, falling back to the company default) — lets the UI show
  // and compute the correct rate instead of a hardcoded guess. Same
  // plan gate as checkout itself, not the tax-management permission —
  // a cashier reading "what's the tax rate" isn't managing tax settings.
  @Get('pos-tax')
  async getPosTax(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
  ) {
    return this.posService.getPosTax(user.companyId, storeId);
  }

  // The bank account shown to a customer paying by transfer at the till.
  // Same plan gate as checkout, not payments.read — a cashier showing the
  // shop's account number isn't managing bank accounts.
  @Get('pos-transfer-account')
  async getPosTransferAccount(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
  ) {
    return this.posService.getPosTransferAccount(user.companyId, storeId);
  }

  // Close-of-day totals by payment method for the till's Orders screen.
  // `from` is the till's own local midnight, so "today" is the shop's day.
  @Get('pos-day-summary')
  async getPosDaySummary(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('from') from: string,
    @Query('to') to?: string,
  ) {
    return this.posService.getPosDaySummary(user.companyId, storeId, from, to);
  }
}
