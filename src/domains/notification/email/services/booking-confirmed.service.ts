import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingConfirmedHtml } from '../templates/booking-confirmed.html';
import { SendBookingConfirmedEmailInput } from '../../input/booking-confirmed.type';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

/** Storefront route that renders pages.services.bookingTerms. */
const BOOKING_TERMS_PATH = '/pages/booking-tos';

@Injectable()
export class BookingConfirmedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingConfirmedEmail(input: SendBookingConfirmedEmailInput) {
    // Send as the merchant (booking@theirdomain.com) when the store is on a
    // verified custom domain, so the confirmation matches the brand the
    // guest just booked with. Falls back to the platform sender otherwise.
    const { from, isCustomDomain, fallback } = await this.sender.resolveFrom(
      input.companyId,
      input.storeId,
      'booking',
      input.storeName ?? null,
    );

    // Terms resolve against the store's OWN domain — never a single global
    // env base URL, which can't be correct for more than one store (same
    // rule as payment links and order-confirmation emails). A
    // salescenta.com link inside merchant-branded mail also reads as a
    // phish. Callers may pass termsUrl explicitly to override.
    let termsUrl = input.termsUrl ?? null;
    if (!termsUrl && input.storeId) {
      const baseUrl = await this.sender.resolveStoreBaseUrl(
        input.companyId,
        input.storeId,
      );
      // Stores always have a domain configured; the template simply omits
      // the link in the unexpected case that lookup comes back empty.
      termsUrl = baseUrl ? `${baseUrl}${BOOKING_TERMS_PATH}` : null;
    }

    const [brand, replyTo] = await Promise.all([
      this.branding.forStore(input.storeId, input.storeName),
      this.branding.replyToFor(input.storeId),
    ]);

    const payload = {
      to: input.toEmail,
      replyTo,
      subject: `Booking confirmed: ${input.serviceName}`,
      html: bookingConfirmedHtml({
        serviceName: input.serviceName,
        startAt: input.startAt,
        guestName: input.guestName,
        storeName: input.storeName,
        brand,
        endAt: input.endAt,
        durationMinutes: input.durationMinutes,
        timezone: input.timezone,
        locale: input.locale,
        priceMinor: input.priceMinor,
        currency: input.currency,
        depositPercent: input.depositPercent,
        depositMinor: input.depositMinor,
        paidMinor: input.paidMinor,
        addons: input.addons,
        bankDetails: input.bankDetails,
        termsUrl,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        notes: input.notes,
        reference: input.reference,
      }),
    };

    try {
      const res = await this.resend.client.emails.send({ ...payload, from });

      // The SDK reports a rejected From in the response body rather than by
      // throwing, so an unverified custom domain surfaces here.
      if (res.error) throw new Error(res.error.message ?? 'Resend error');

      return res;
    } catch (error: any) {
      // A custom domain that isn't verified in Resend yet must not cost the
      // guest their confirmation — retry once on the platform sender.
      if (isCustomDomain) {
        console.error(
          `Booking confirmation from "${from}" failed (${error?.message}); retrying as ${fallback}`,
        );
        try {
          const res = await this.resend.client.emails.send({
            ...payload,
            from: fallback,
          });
          if (res.error) throw new Error(res.error.message ?? 'Resend error');
          return res;
        } catch (retryError: any) {
          console.error('Failed to send booking confirmed email:', retryError);
          throw retryError;
        }
      }

      console.error('Failed to send booking confirmed email:', error);
      throw error;
    }
  }
}
