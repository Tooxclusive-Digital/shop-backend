import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingConfirmedHtml } from '../templates/booking-confirmed.html';
import { SendBookingConfirmedEmailInput } from '../../input/booking-confirmed.type';

@Injectable()
export class BookingConfirmedNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendBookingConfirmedEmail(input: SendBookingConfirmedEmailInput) {
    try {
      await this.resend.client.emails.send({
        to: input.toEmail,
        from: 'noreply@salescenta.com',
        subject: `Booking Confirmed — ${input.serviceName}`,
        html: bookingConfirmedHtml({
          serviceName: input.serviceName,
          startAt: input.startAt,
          guestName: input.guestName,
          storeName: input.storeName,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send booking confirmed email:', error);
      throw error;
    }
  }
}
