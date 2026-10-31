import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { bookingTransferDueHtml } from '../templates/booking-transfer-due.html';
import { SendBookingTransferDueEmailInput } from '../../input/booking-transfer-due.type';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

/**
 * The guest's record of a booking held for a bank transfer: what to send,
 * where, the reference and the deadline. The booking page shows the same,
 * but a guest who closes it would otherwise have nothing to pay from.
 */
@Injectable()
export class BookingTransferDueNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendBookingTransferDueEmail(input: SendBookingTransferDueEmailInput) {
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
      subject: `Transfer to confirm your ${input.serviceName} booking`,
      html: bookingTransferDueHtml({
        serviceName: input.serviceName,
        startAt: input.startAt,
        endAt: input.endAt,
        guestName: input.guestName,
        storeName: input.storeName,
        brand,
        timezone: input.timezone,
        locale: input.locale,
        amountMinor: input.amountMinor,
        currency: input.currency,
        kind: input.kind,
        totalMinor: input.totalMinor,
        holdExpiresAt: input.holdExpiresAt,
        reference: input.reference,
        bankDetails: input.bankDetails,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
      }),
    };

    try {
      const res = await this.resend.client.emails.send({ ...payload, from });
      if (res.error) throw new Error(res.error.message ?? 'Resend error');
      return res;
    } catch (error: any) {
      if (isCustomDomain) {
        console.error(
          `Booking transfer due from "${from}" failed (${error?.message}); retrying as ${fallback}`,
        );
        const res = await this.resend.client.emails.send({
          ...payload,
          from: fallback,
        });
        if (res.error) throw new Error(res.error.message ?? 'Resend error');
        return res;
      }
      throw error;
    }
  }
}
