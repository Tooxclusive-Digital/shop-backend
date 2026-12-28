// src/channels/admin/credits/credits.controller.ts
import { Controller, Get, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { GetTransactionsDto } from './dto/credits.dto';

/**
 * A merchant's credits, to read. They only go up through a payment, the
 * plan, or support (platform/merchants/:id/billing/credits): a merchant's
 * own login must never be able to add them.
 */
@Controller('credits')
@UseGuards(JwtAuthGuard)
export class CreditsController extends BaseController {
  constructor(private readonly credits: CreditService) {
    super();
  }

  @Get('balance')
  @SetMetadata('permissions', ['credits.read'])
  getBalance(@CurrentUser() user: User) {
    return this.credits.getBalance(user.companyId);
  }

  @Get('transactions')
  @SetMetadata('permissions', ['credits.read'])
  getTransactions(@CurrentUser() user: User, @Query() q: GetTransactionsDto) {
    return this.credits.getTransactions(user.companyId, q);
  }
}
