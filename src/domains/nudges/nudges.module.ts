import { Module } from '@nestjs/common';
import { InventoryModule } from 'src/domains/commerce/inventory/inventory.module';
import { AnalyticsModule } from 'src/domains/analytics/analytics.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { CompanySettingsModule } from 'src/domains/company-settings/company-settings.module';
import { NudgesService } from './services/nudges.service';
import { NudgesCronService } from './services/nudges-cron.service';

@Module({
  imports: [
    InventoryModule,
    AnalyticsModule,
    SubscriptionsModule,
    CompanySettingsModule,
  ],
  providers: [NudgesService, NudgesCronService],
  exports: [NudgesService],
})
export class NudgesModule {}
