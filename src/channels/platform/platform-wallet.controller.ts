import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { WalletPayoutsService } from 'src/domains/billing/wallet/wallet-payouts.service';
import { MerchantWalletService } from 'src/domains/billing/wallet/merchant-wallet.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { ApprovePayoutDto } from './dto/approve-payout.dto';

/**
 * Wallet payouts for the support app: what SalesCenta owes merchants for
 * the sales it made as the seller, and approving the transfers that pay
 * them. Platform-only, behind the shared internal key.
 */
@Controller('platform/wallet')
@UseGuards(PlatformAdminGuard)
export class PlatformWalletController extends BaseController {
  constructor(
    private readonly payouts: WalletPayoutsService,
    private readonly wallet: MerchantWalletService,
  ) {
    super();
  }

  /** Owed across merchants, waiting for approval, and the Paystack balance. */
  @Get('summary')
  summary() {
    return this.payouts.platformSummary();
  }

  @Get('payouts')
  list(@Query('status') status?: string) {
    return this.payouts.listForPlatform(status || undefined);
  }

  /** Sends the payout as a Paystack Transfer from SalesCenta's balance. */
  @Post('payouts/:id/approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApprovePayoutDto,
  ) {
    return this.payouts.approve(id, dto.approvedBy);
  }

  /**
   * Runs the schedule's steps now: release sales past their hold, then
   * gather payouts. For when a payout is wanted before Monday's run.
   */
  @Post('payouts/run')
  async runNow() {
    const released = await this.wallet.releaseDue();
    const { created } = await this.payouts.createRuns();
    return { released, created };
  }
}
