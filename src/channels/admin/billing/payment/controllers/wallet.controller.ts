import { Controller, Get, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from 'src/channels/admin/common/guards/jwt-auth.guard';
import { CurrentUser } from 'src/channels/admin/common/decorator/current-user.decorator';
import { MerchantWalletService } from 'src/domains/billing/wallet/merchant-wallet.service';
import { WalletQueryDto } from '../dto/wallet.dto';

/**
 * What SalesCenta owes this merchant for its international sales, and the
 * payouts it has made them. Read-only: payouts are approved by SalesCenta.
 */
@Controller('wallet')
@UseGuards(JwtAuthGuard)
export class WalletController extends BaseController {
  constructor(private readonly wallet: MerchantWalletService) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['billing.payments.read'])
  overview(@CurrentUser() user: User, @Query() query: WalletQueryDto) {
    return this.wallet.overview(user.companyId, query);
  }
}
