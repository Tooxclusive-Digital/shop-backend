import { Module } from '@nestjs/common';
import { InvoiceModule } from './invoice/invoice.module';
import { PaymentModule } from './payment/payment.module';
import { TaxModule } from './tax/tax.module';
import { PublicInvoicesModule } from './public-invoices/public-invoices.module';
import { BankAccountsModule } from './bank-accounts/bank-accounts.module';
import { AdminPaymentLinksModule } from './payment-links/payment-links.module';

@Module({
  imports: [
    PublicInvoicesModule,
    TaxModule,
    PaymentModule,
    InvoiceModule,
    BankAccountsModule,
    AdminPaymentLinksModule,
  ],
})
export class AdminFinanceModule {}
