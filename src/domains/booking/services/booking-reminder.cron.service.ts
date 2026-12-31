import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { BookingRemindersService } from './booking-reminders.service';

// Every 15 minutes, so a reminder lands between 23¾ and 24 hours before
// the appointment. Production only, like every other cron here.
@Injectable()
export class BookingReminderCronService {
  private readonly logger = new Logger(BookingReminderCronService.name);

  constructor(private readonly reminders: BookingRemindersService) {}

  @Cron('*/15 * * * *')
  @TrackJob('booking-reminders')
  async runReminderSweep(): Promise<void> {
    try {
      const sent = await this.reminders.sendDueReminders();
      if (sent > 0) {
        this.logger.log(`[BookingReminderCron] Sent ${sent} reminder(s).`);
      }
    } catch (err: any) {
      this.logger.error(
        `[BookingReminderCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
