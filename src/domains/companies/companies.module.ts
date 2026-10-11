import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { BullModule } from '@nestjs/bullmq';
import { InvoiceService } from '../billing/invoice/invoice.service';
import { InvoiceTotalsService } from '../billing/invoice/invoice-totals.service';
import { AuthModule } from '../auth/auth.module';
import { DemoStoresService } from './wipe/demo-stores.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'permission-seed-queue',
    }),
    AuthModule,
  ],
  providers: [
    CompaniesService,
    InvoiceService,
    InvoiceTotalsService,
    DemoStoresService,
  ],
  exports: [CompaniesService, DemoStoresService],
})
export class CompaniesModule {}
