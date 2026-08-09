import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingEmailVerificationHtml } from '../templates/booking-email-verification.html';
import { SendBookingEmailVerificationInput } from '../../input/booking-email-verification.type';

@Injectable()
export class BookingEmailVerificationNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendBookingEmailVerification(input: SendBookingEmailVerificationInput) {
    try {
      await this.resend.client.emails.send({
        to: input.toEmail,
        from: 'noreply@salescenta.com',
        subject: `Your verification code: ${input.code}`,
        html: bookingEmailVerificationHtml({
          code: input.code,
          storeName: input.storeName,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send booking email verification:', error);
      throw error;
    }
  }
}
