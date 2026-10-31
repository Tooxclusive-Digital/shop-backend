import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingRequestReceivedHtml } from '../templates/booking-request-received.html';
import { SendBookingRequestReceivedEmailInput } from '../../input/booking-request-received.type';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

@Injectable()
export class BookingRequestReceivedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingRequestReceivedEmail(
    input: SendBookingRequestReceivedEmailInput,
  ) {
    const { from, isCustomDomain, fallback } = await this.sender.resolveFrom(
      input.companyId,
      input.storeId,
      'booking',
      input.storeName ?? null,
    );

    const [brand, replyTo] = await Promise.all([
      this.branding.forStore(input.storeId, input.storeName),
      this.branding.replyToFor(input.storeId),
    ]);

    const payload = {
      to: input.toEmail,
      replyTo,
      subject: `We’ve got your booking request for ${input.serviceName}`,
      html: bookingRequestReceivedHtml({
        serviceName: input.serviceName,
        startAt: input.startAt,
        guestName: input.guestName,
        storeName: input.storeName,
        brand,
        endAt: input.endAt,
        timezone: input.timezone,
        locale: input.locale,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        reference: input.reference,
      }),
    };

    try {
      const res = await this.resend.client.emails.send({ ...payload, from });

      if (res.error) throw new Error(res.error.message ?? 'Resend error');

      return res;
    } catch (error: any) {
      if (isCustomDomain) {
        console.error(
          `Booking request received from "${from}" failed (${error?.message}); retrying as ${fallback}`,
        );
        try {
          const res = await this.resend.client.emails.send({
            ...payload,
            from: fallback,
          });
          if (res.error) throw new Error(res.error.message ?? 'Resend error');
          return res;
        } catch (retryError: any) {
          console.error(
            'Failed to send booking request received email:',
            retryError,
          );
          throw retryError;
        }
      }

      console.error('Failed to send booking request received email:', error);
      throw error;
    }
  }
}
