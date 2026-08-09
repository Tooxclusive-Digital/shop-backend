import { Module } from '@nestjs/common';
import { BookingCheckoutService } from './services/booking-checkout.service';
import { BookingHoldExpiryCronService } from './services/booking-hold-expiry.cron.service';
import { BookingEmailVerificationService } from './services/booking-email-verification.service';
import { BookingModule } from 'src/domains/booking/booking.module';
import { SubscriptionsModule } from 'src/domains/subscriptions/subscriptions.module';
import { StoresModule } from 'src/domains/commerce/stores/stores.module';
import { PaymentModule } from 'src/domains/billing/payment/payment.module';
import { NotificationModule } from 'src/domains/notification/notification.module';

@Module({
  imports: [
    BookingModule,
    SubscriptionsModule,
    StoresModule,
    PaymentModule,
    NotificationModule,
  ],
  providers: [
    BookingCheckoutService,
    BookingHoldExpiryCronService,
    BookingEmailVerificationService,
  ],
  exports: [BookingCheckoutService, BookingEmailVerificationService],
})
export class BookingCheckoutModule {}
