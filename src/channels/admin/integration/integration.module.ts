import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { ZohoModule } from './zoho/zoho.module';
import { GoogleCalendarModule } from './google-calendar/google-calendar.module';
import { CentahrAdminModule } from './centahr/centahr-admin.module';
import { InstagramAdminModule } from './instagram/instagram-admin.module';

@Module({
  imports: [
    AnalyticsModule,
    ZohoModule,
    GoogleCalendarModule,
    CentahrAdminModule,
    InstagramAdminModule,
  ],
})
export class AdminIntegrationModule {}
