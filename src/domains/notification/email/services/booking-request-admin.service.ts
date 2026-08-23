import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingRequestAdminHtml } from '../templates/booking-request-admin.html';
import { SendBookingRequestAdminEmailInput } from '../../input/booking-request-admin.type';

@Injectable()
export class BookingRequestAdminNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendBookingRequestAdminEmail(input: SendBookingRequestAdminEmailInput) {
    try {
      const scheduleUrl = process.env.CLIENT_DASHBOARD_URL
        ? `${process.env.CLIENT_DASHBOARD_URL}/bookings/schedule`
        : undefined;

      await this.resend.client.emails.send({
        to: input.toEmail,
        from: 'noreply@salescenta.com',
        subject: input.requiresApproval
          ? `Booking Request — ${input.serviceName}`
          : `New Booking — ${input.serviceName}`,
        html: bookingRequestAdminHtml({
          serviceName: input.serviceName,
          startAt: input.startAt,
          guestName: input.guestName,
          guestEmail: input.guestEmail,
          guestPhone: input.guestPhone,
          priceMinor: input.priceMinor,
          currency: input.currency,
          addons: input.addons,
          customerNote: input.customerNote,
          storeName: input.storeName,
          scheduleUrl,
          timezone: input.timezone,
          requiresApproval: input.requiresApproval,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send booking request admin email:', error);
      throw error;
    }
  }
}
