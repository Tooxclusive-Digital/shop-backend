import { Module } from '@nestjs/common';
import { GoogleCalendarService } from './google-calendar.service';
import { GoogleCalendarOAuthService } from './google-calendar-oauth.service';
import { GoogleCalendarSyncService } from './google-calendar-sync.service';

@Module({
  providers: [
    GoogleCalendarService,
    GoogleCalendarOAuthService,
    GoogleCalendarSyncService,
  ],
  exports: [
    GoogleCalendarService,
    GoogleCalendarOAuthService,
    GoogleCalendarSyncService,
  ],
})
export class GoogleCalendarModule {}
