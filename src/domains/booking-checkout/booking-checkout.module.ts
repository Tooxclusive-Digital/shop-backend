import { Module } from '@nestjs/common';
import { BookingCheckoutService } from './services/booking-checkout.service';
import { BookingHoldExpiryCronService } from './services/booking-hold-expiry.cron.service';
import { BookingModule } from 'src/domains/booking/booking.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';

@Module({
  imports: [BookingModule, SubscriptionsModule],
  providers: [BookingCheckoutService, BookingHoldExpiryCronService],
  exports: [BookingCheckoutService],
})
export class BookingCheckoutModule {}
