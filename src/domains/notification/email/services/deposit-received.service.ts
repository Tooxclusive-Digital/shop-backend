import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { depositReceivedHtml } from '../templates/deposit-received.html';
import { SendDepositReceivedEmailInput } from '../../input/deposit-received.type';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

@Injectable()
export class DepositReceivedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async sendDepositReceivedEmail(input: SendDepositReceivedEmailInput) {
    // Same merchant-branded-from-domain pattern as the booking confirmation
    // email — the guest already got that email from this address, so the
    // deposit receipt should match.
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
      subject: `Deposit received for ${input.serviceName}`,
      html: depositReceivedHtml({
        serviceName: input.serviceName,
        startAt: input.startAt,
        guestName: input.guestName,
        storeName: input.storeName,
        brand,
        timezone: input.timezone,
        locale: input.locale,
        currency: input.currency,
        depositPercent: input.depositPercent,
        depositMinor: input.depositMinor,
        totalMinor: input.totalMinor,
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
          `Deposit received email from "${from}" failed (${error?.message}); retrying as ${fallback}`,
        );
        try {
          const res = await this.resend.client.emails.send({
            ...payload,
            from: fallback,
          });
          if (res.error) throw new Error(res.error.message ?? 'Resend error');
          return res;
        } catch (retryError: any) {
          console.error('Failed to send deposit received email:', retryError);
          throw retryError;
        }
      }

      console.error('Failed to send deposit received email:', error);
      throw error;
    }
  }
}
