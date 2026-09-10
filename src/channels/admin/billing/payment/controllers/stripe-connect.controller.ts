import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';

import { User } from 'src/channels/admin/common/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from 'src/channels/admin/common/guards/jwt-auth.guard';
import { CurrentUser } from 'src/channels/admin/common/decorator/current-user.decorator';
import { StripeConnectService } from 'src/domains/billing/payment/services/stripe-connect.service';

/**
 * Stripe Connect onboarding for merchants.
 *
 * Replaces the old "paste your API keys" flow: the merchant clicks once,
 * completes Stripe's own hosted onboarding, and comes back — we store an
 * account id rather than their secret key.
 */
@Controller('payments')
@UseGuards(JwtAuthGuard)
export class StripeConnectController extends BaseController {
  constructor(private readonly connect: StripeConnectService) {
    super();
  }

  /** Where Stripe sends the merchant back to. The dashboard route reads the
   * result and re-syncs status, so both outcomes land somewhere sensible. */
  private buildUrls(storeId: string) {
    const base = (
      process.env.CLIENT_DASHBOARD_URL ?? 'http://localhost:3000'
    ).replace(/\/$/, '');
    const target = `${base}/settings/payment-methods`;

    return {
      returnUrl: `${process.env.STRIPE_CONNECT_RETURN_URL ?? target}?stripe=return&storeId=${storeId}`,
      // Account links are single-use and expire — Stripe hits this when the
      // merchant returns to a stale one, and we mint a fresh link.
      refreshUrl: `${process.env.STRIPE_CONNECT_REFRESH_URL ?? target}?stripe=refresh&storeId=${storeId}`,
    };
  }

  /**
   * Start (or resume) onboarding. Safe to call repeatedly — the connected
   * account is created once and reused; only the link is regenerated.
   */
  @Post('admin/stores/stripe-connect/onboarding-link')
  @SetMetadata('permissions', ['payments.write'])
  async createOnboardingLink(
    @CurrentUser() user: User,
    @Body() body: { storeId: string },
  ) {
    return this.connect.createOnboardingLink(
      user.companyId,
      body.storeId,
      this.buildUrls(body.storeId),
    );
  }

  /** Live account state, pulled from Stripe and mirrored locally. */
  @Get('admin/stores/stripe-connect/status')
  @SetMetadata('permissions', ['payments.read'])
  async getStatus(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
  ) {
    return this.connect.syncStatus(user.companyId, storeId);
  }

  /** One-click into Stripe's hosted Express dashboard (payouts, balance). */
  @Post('admin/stores/stripe-connect/dashboard-link')
  @SetMetadata('permissions', ['payments.write'])
  async createDashboardLink(
    @CurrentUser() user: User,
    @Body() body: { storeId: string },
  ) {
    return this.connect.createDashboardLink(user.companyId, body.storeId);
  }

  /** Detaches locally and disables Stripe at checkout. The Stripe account
   * itself is left intact — it's the merchant's, and holds their history. */
  @Post('admin/stores/stripe-connect/disconnect')
  @SetMetadata('permissions', ['payments.write'])
  async disconnect(
    @CurrentUser() user: User,
    @Body() body: { storeId: string },
  ) {
    return this.connect.disconnect(user.companyId, body.storeId);
  }
}
