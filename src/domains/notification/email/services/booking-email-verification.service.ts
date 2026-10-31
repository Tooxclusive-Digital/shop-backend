import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingEmailVerificationHtml } from '../templates/booking-email-verification.html';
import { SendBookingEmailVerificationInput } from '../../input/booking-email-verification.type';
import { EmailSenderService, sendAsStore } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

@Injectable()
export class BookingEmailVerificationNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  async sendBookingEmailVerification(input: SendBookingEmailVerificationInput) {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(input.storeId, input.storeName),
      this.branding.replyToFor(input.storeId),
      this.sender.resolveFrom(
        input.companyId,
        input.storeId,
        'booking',
        input.storeName,
      ),
    ]);

    try {
      await sendAsStore(this.resend.client, from, {
        to: input.toEmail,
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
