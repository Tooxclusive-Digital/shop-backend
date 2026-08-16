import { Module } from '@nestjs/common';
import { GoogleCalendarController } from './google-calendar.controller';
import { GoogleCalendarService } from 'src/domains/integration/google-calendar/google-calendar.service';
import { GoogleCalendarOAuthService } from 'src/domains/integration/google-calendar/google-calendar-oauth.service';

@Module({
  controllers: [GoogleCalendarController],
  providers: [GoogleCalendarService, GoogleCalendarOAuthService],
})
export class GoogleCalendarModule {}
