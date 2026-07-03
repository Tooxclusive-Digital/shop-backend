import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { BullModule } from '@nestjs/bullmq';
import { InvoiceService } from '../billing/invoice/invoice.service';
import { InvoiceTotalsService } from '../billing/invoice/invoice-totals.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'permission-seed-queue',
    }),
    AuthModule,
  ],
  providers: [CompaniesService, InvoiceService, InvoiceTotalsService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
