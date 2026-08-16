import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { ZohoModule } from './zoho/zoho.module';
import { GoogleCalendarModule } from './google-calendar/google-calendar.module';

@Module({
  imports: [AnalyticsModule, ZohoModule, GoogleCalendarModule],
  exports: [AnalyticsModule, GoogleCalendarModule],
})
export class IntegrationModule {}
