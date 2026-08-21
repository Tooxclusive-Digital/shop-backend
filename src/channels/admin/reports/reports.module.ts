import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsModule as ReportsDomainModule } from 'src/domains/reports/reports.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  // SubscriptionsModule is needed for PlanGuard, which injects
  // CompanySubscriptionsService. Without it the guard cannot be
  // constructed and every request 401s before reaching the handler.
  imports: [ReportsDomainModule, SubscriptionsModule],
  controllers: [ReportsController],
})
export class AdminReportsModule {}
