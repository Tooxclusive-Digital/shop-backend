import { Module } from '@nestjs/common';
import { BankAccountsController } from './bank-accounts.controller';
import { CompanyBankAccountsModule } from 'src/domains/finance/company-bank-accounts/company-bank-accounts.module';
import { PaymentModule } from 'src/domains/finance/payment/payment.module';

@Module({
  // PaymentModule supplies PaystackSubaccountsService — the bank list and
  // account resolution the account form verifies against.
  imports: [CompanyBankAccountsModule, PaymentModule],
  controllers: [BankAccountsController],
})
export class BankAccountsModule {}
