import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { ZohoModule } from './zoho/zoho.module';
import { GoogleCalendarModule } from './google-calendar/google-calendar.module';
import { CentahrAdminModule } from './centahr/centahr-admin.module';

@Module({
  imports: [
    AnalyticsModule,
    ZohoModule,
    GoogleCalendarModule,
    CentahrAdminModule,
  ],
})
export class AdminIntegrationModule {}
