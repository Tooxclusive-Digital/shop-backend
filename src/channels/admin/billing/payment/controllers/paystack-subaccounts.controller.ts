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
import { PaystackSubaccountsService } from 'src/domains/billing/payment/services/paystack-subaccounts.service';

/**
 * Settlement details for merchants who transact under our Paystack
 * integration.
 *
 * Enterprise merchants don't use this at all — they keep their own API keys
 * and remain Paystack's customer. Everyone else gives us a bank account, we
 * create a subaccount against it, and Paystack settles their share directly
 * while crediting our percentage to us.
 */
@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaystackSubaccountsController extends BaseController {
  constructor(private readonly subaccounts: PaystackSubaccountsService) {
    super();
  }

  /** Bank list for the settlement-account dropdown. */
  @Get('admin/stores/paystack-subaccount/banks')
  @SetMetadata('permissions', ['payments.read'])
  async listBanks(@Query('currency') currency?: string) {
    return this.subaccounts.listBanks(currency ?? 'NGN');
  }

  /**
   * Resolves an account number to the name on the account, so the merchant
   * can confirm it's theirs before saving.
   */
  @Get('admin/stores/paystack-subaccount/resolve')
  @SetMetadata('permissions', ['payments.write'])
  async resolveAccount(
    @Query('accountNumber') accountNumber: string,
    @Query('bankCode') bankCode: string,
  ) {
    return this.subaccounts.resolveAccount(accountNumber, bankCode);
  }

  @Get('admin/stores/paystack-subaccount/status')
  @SetMetadata('permissions', ['payments.read'])
  async getStatus(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
  ) {
    return this.subaccounts.getStatus(user.companyId, storeId);
  }

  /**
   * Saves settlement details, creating the subaccount or updating it.
   *
   * Note both paths restart Paystack's first-payout hold — the UI warns
   * about this before a merchant edits details that are already working.
   */
  @Post('admin/stores/paystack-subaccount')
  @SetMetadata('permissions', ['payments.write'])
  async createOrUpdate(
    @CurrentUser() user: User,
    @Body()
    body: {
      storeId: string;
      bankCode: string;
      accountNumber: string;
      businessName?: string;
    },
  ) {
    return this.subaccounts.createOrUpdate(user.companyId, body.storeId, {
      bankCode: body.bankCode,
      accountNumber: body.accountNumber,
      businessName: body.businessName,
    });
  }

  @Post('admin/stores/paystack-subaccount/disconnect')
  @SetMetadata('permissions', ['payments.write'])
  async disconnect(
    @CurrentUser() user: User,
    @Body() body: { storeId: string },
  ) {
    return this.subaccounts.disconnect(user.companyId, body.storeId);
  }
}
