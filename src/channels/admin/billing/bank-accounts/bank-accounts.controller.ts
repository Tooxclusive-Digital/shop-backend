import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Ip,
  Query,
  SetMetadata,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { CompanyBankAccountsService } from 'src/domains/billing/company-bank-accounts/company-bank-accounts.service';
import { PaystackSubaccountsService } from 'src/domains/billing/payment/services/paystack-subaccounts.service';
import { CreateBankAccountDto } from './dto/create-bank-account.dto';
import { UpdateBankAccountDto } from './dto/update-bank-account.dto';

@Controller('billing/bank-accounts')
@UseGuards(JwtAuthGuard)
export class BankAccountsController extends BaseController {
  constructor(
    private readonly service: CompanyBankAccountsService,
    private readonly subaccounts: PaystackSubaccountsService,
  ) {
    super();
  }

  /**
   * @param storeId Scopes the list to one store — its own accounts plus every
   *   company-wide one. Omit it to manage the full set (settings), pass it to
   *   pick one for a document (issue invoice), where offering another store's
   *   account would put the wrong bank details in front of a customer.
   */
  @Get()
  @SetMetadata('permissions', ['payments.read'])
  async list(@CurrentUser() user: User, @Query('storeId') storeId?: string) {
    return this.service.list(user.companyId, storeId ?? null);
  }

  /**
   * Banks available for a currency, for the account form's dropdown.
   *
   * Paystack-backed, so it returns 283 banks for NGN and nothing outside it —
   * an empty list is the signal that this currency can't be verified, not an
   * error. The form falls back to a free-text bank name there.
   */
  @Get('banks')
  @SetMetadata('permissions', ['payments.read'])
  async listBanks(@Query('currency') currency?: string) {
    return this.subaccounts.listBanks(currency ?? 'NGN');
  }

  /**
   * Resolves an account number to the name on the account.
   *
   * This is what "verified" means here: Paystack confirming the number and
   * bank actually belong to that name, so a typo can't quietly send a
   * customer's money somewhere else.
   */
  @Get('resolve')
  // Read-level: it looks up a name and changes nothing. Gating it on write
  // meant the account form fired a 403 on every keystroke for anyone who
  // could see the page but not edit it.
  @SetMetadata('permissions', ['payments.read'])
  async resolveAccount(
    @Query('accountNumber') accountNumber: string,
    @Query('bankCode') bankCode: string,
  ) {
    return this.subaccounts.resolveAccount(accountNumber, bankCode);
  }

  @Post()
  @SetMetadata('permissions', ['payments.write'])
  async create(
    @CurrentUser() user: User,
    @Body() dto: CreateBankAccountDto,
    @Ip() ip: string,
  ) {
    return this.service.create(user.companyId, dto, { id: user.id, ip });
  }

  @Patch(':id')
  @SetMetadata('permissions', ['payments.write'])
  async update(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBankAccountDto,
    @Ip() ip: string,
  ) {
    return this.service.update(user.companyId, id, dto, { id: user.id, ip });
  }

  /**
   * Makes this account the one Paystack settles to.
   *
   * Creates (or updates) the subaccount from the account's own bank details,
   * so the merchant never re-enters numbers they've already given us. Only
   * one account per company can hold this, and only a verified one — Paystack
   * needs a real bank code to settle.
   */
  @Post(':id/payout')
  @SetMetadata('permissions', ['payments.write'])
  async setPayout(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('storeId') storeId?: string,
  ) {
    return this.subaccounts.setPayoutAccount(user.companyId, id, storeId);
  }

  /** Stops Paystack settling to this company. Card payments stop with it. */
  @Post('payout/clear')
  @SetMetadata('permissions', ['payments.write'])
  async clearPayout(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    return this.subaccounts.clearPayoutAccount(user.companyId, storeId);
  }

  @Delete(':id')
  @SetMetadata('permissions', ['payments.write'])
  async remove(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.service.remove(user.companyId, id, { id: user.id, ip });
  }
}
