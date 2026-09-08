import { Module } from '@nestjs/common';
import { ExpensesService } from './expenses.service';
import { ExpenseLookupsService } from './expense-lookups.service';
import { ExpenseImportService } from './expense-import.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AuditModule } from 'src/domains/audit/audit.module';

@Module({
  imports: [AuditModule],
  // AwsService is provided rather than imported, matching every other
  // domain module that touches S3 — there is no AwsModule.
  providers: [
    ExpensesService,
    ExpenseLookupsService,
    ExpenseImportService,
    AwsService,
  ],
  exports: [ExpensesService, ExpenseLookupsService, ExpenseImportService],
})
export class ExpensesModule {}
