import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';
import {
  bookingReminderHtml,
  BookingReminderTemplateData,
} from '../templates/booking-reminder.html';

/** Storefront route that renders pages.services.bookingTerms. */
const BOOKING_TERMS_PATH = '/pages/booking-tos';

export type SendBookingReminderEmailInput = Omit<
  BookingReminderTemplateData,
  'brand' | 'termsUrl'
> & {
  toEmail: string;
  companyId: string;
  storeId: string;
};

/**
 * The day-before reminder for a confirmed appointment.
 *
 * Sent the way the confirmation is: as the merchant when their store is on
 * a verified custom domain, on the platform sender otherwise, and retried
 * once on the platform sender if the custom domain is refused.
 */
@Injectable()
export class BookingReminderNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingReminderEmail(input: SendBookingReminderEmailInput) {
    const { toEmail, companyId, storeId, ...data } = input;

    const { from, isCustomDomain, fallback } = await this.sender.resolveFrom(
      companyId,
      storeId,
      'booking',
      data.storeName ?? null,
    );
    const baseUrl = await this.sender.resolveStoreBaseUrl(companyId, storeId);
    const [brand, replyTo] = await Promise.all([
      this.branding.forStore(storeId, data.storeName),
      this.branding.replyToFor(storeId),
    ]);

    const payload = {
      to: toEmail,
      replyTo,
      subject: `Reminder: ${data.serviceName}`,
      html: bookingReminderHtml({
        ...data,
        brand,
        termsUrl: baseUrl ? `${baseUrl}${BOOKING_TERMS_PATH}` : null,
      }),
    };

    try {
      const res = await this.resend.client.emails.send({ ...payload, from });
      // The SDK reports a rejected From in the response body rather than by
      // throwing, so an unverified custom domain surfaces here.
      if (res.error) throw new Error(res.error.message ?? 'Resend error');
      return res;
    } catch (error: any) {
      if (!isCustomDomain) throw error;
      const res = await this.resend.client.emails.send({
        ...payload,
        from: fallback,
      });
      if (res.error) throw new Error(res.error.message ?? 'Resend error');
      return res;
    }
  }
}
