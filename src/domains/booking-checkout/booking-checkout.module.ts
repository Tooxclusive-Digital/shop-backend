import { Module } from '@nestjs/common';
import { BookingCheckoutService } from './services/booking-checkout.service';
import { BookingHoldExpiryCronService } from './services/booking-hold-expiry.cron.service';
import { BookingModule } from 'src/domains/booking/booking.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';

@Module({
  imports: [
    BookingModule,
    SubscriptionsModule,
    NotificationModule,
    StoresModule,
  ],
  providers: [BookingCheckoutService, BookingHoldExpiryCronService],
  exports: [BookingCheckoutService],
})
export class BookingCheckoutModule {}
