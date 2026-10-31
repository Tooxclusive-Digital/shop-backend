import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingCancelledHtml } from '../templates/booking-cancelled.html';
import { SendBookingCancelledEmailInput } from '../../input/booking-cancelled.type';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

@Injectable()
export class BookingCancelledNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingCancelledEmail(input: SendBookingCancelledEmailInput) {
    // Same branded-sender resolution as booking-confirmed — a cancellation
    // notice should still look like it came from the merchant the guest
    // actually booked with, not a generic platform address.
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
      subject: `Your ${input.serviceName} booking is cancelled`,
      html: bookingCancelledHtml({
        serviceName: input.serviceName,
        startAt: input.startAt,
        guestName: input.guestName,
        storeName: input.storeName,
        brand,
        endAt: input.endAt,
        timezone: input.timezone,
        locale: input.locale,
        cancellationReason: input.cancellationReason,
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
          `Booking cancellation from "${from}" failed (${error?.message}); retrying as ${fallback}`,
        );
        try {
          const res = await this.resend.client.emails.send({
            ...payload,
            from: fallback,
          });
          if (res.error) throw new Error(res.error.message ?? 'Resend error');
          return res;
        } catch (retryError: any) {
          console.error('Failed to send booking cancelled email:', retryError);
          throw retryError;
        }
      }

      console.error('Failed to send booking cancelled email:', error);
      throw error;
    }
  }
}
