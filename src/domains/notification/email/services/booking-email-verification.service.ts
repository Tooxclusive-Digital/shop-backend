import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingEmailVerificationHtml } from '../templates/booking-email-verification.html';
import { SendBookingEmailVerificationInput } from '../../input/booking-email-verification.type';
import { storeFrom } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

@Injectable()
export class BookingEmailVerificationNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingEmailVerification(input: SendBookingEmailVerificationInput) {
    const [brand, replyTo] = await Promise.all([
      this.branding.forStore(input.storeId, input.storeName),
      this.branding.replyToFor(input.storeId),
    ]);

    try {
      await this.resend.client.emails.send({
        to: input.toEmail,
        from: storeFrom(input.storeName),
        replyTo,
        subject: `Your verification code: ${input.code}`,
        html: bookingEmailVerificationHtml({
          code: input.code,
          storeName: input.storeName,
          brand,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send booking email verification:', error);
      throw error;
    }
  }
}
