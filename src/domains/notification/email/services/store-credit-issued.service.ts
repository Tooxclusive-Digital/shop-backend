import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  storeCreditIssuedHtml,
  storeCreditIssuedSubject,
} from '../templates/store-credit-issued.html';
import { EmailSenderService } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';

export type SendStoreCreditIssuedInput = {
  companyId: string;
  storeId: string | null;
  storeName?: string;
  toEmail: string;
  customerName?: string | null;
  currency: string;
  amountMinor: number;
  balanceMinor: number;
  reason: string;
};

/** Tells a customer that store credit has been added for them. */
@Injectable()
export class StoreCreditIssuedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
    private readonly branding: EmailBrandingService,
  ) {}

  async send(input: SendStoreCreditIssuedInput) {
    const [brand, replyTo, resolved] = await Promise.all([
      this.branding.forStore(input.storeId, input.storeName),
      this.branding.replyToFor(input.storeId),
      this.sender.resolveFrom(
        input.companyId,
        input.storeId,
        'hello',
        input.storeName ?? null,
      ),
    ]);
    const { from, isCustomDomain, fallback } = resolved;

    const payload = {
      to: input.toEmail,
      replyTo,
      subject: storeCreditIssuedSubject({
        amountMinor: input.amountMinor,
        currency: input.currency,
        storeName: input.storeName,
      }),
      html: storeCreditIssuedHtml({
        customerName: input.customerName,
        storeName: input.storeName,
        brand,
        currency: input.currency,
        amountMinor: input.amountMinor,
        balanceMinor: input.balanceMinor,
        reason: input.reason,
      }),
    };

    try {
      const res = await this.resend.client.emails.send({ ...payload, from });
      if (res.error) throw new Error(res.error.message ?? 'Resend error');
      return res;
    } catch (error: any) {
      if (!isCustomDomain) throw error;
      console.error(
        `Store credit email from "${from}" failed (${error?.message}); retrying as ${fallback}`,
      );
      const res = await this.resend.client.emails.send({
        ...payload,
        from: fallback,
      });
      if (res.error) throw new Error(res.error.message ?? 'Resend error');
      return res;
    }
  }
}
