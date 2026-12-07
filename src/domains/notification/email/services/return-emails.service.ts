import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  returnReceivedHtml,
  returnReceivedSubject,
  ReturnReceivedTemplateData,
} from '../templates/return-received.html';
import {
  returnProcessedHtml,
  returnProcessedSubject,
  ReturnProcessedTemplateData,
} from '../templates/return-processed.html';
import { EmailBrandingService } from './email-branding.service';
import { EmailSenderService, sendAsStore } from './email-sender.service';

type StoreRef = { companyId: string; storeId: string; toEmail: string };

/**
 * Returns, to the customer, from the store: "we've received your return"
 * when it's logged, and what they got for it once it's processed.
 */
@Injectable()
export class ReturnEmailsService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  private async send(
    ref: StoreRef,
    storeName: string | undefined,
    subject: string,
    html: (
      brand: Awaited<ReturnType<EmailBrandingService['forStore']>>,
    ) => string,
    attachments?: { filename: string; path: string }[],
  ) {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(ref.storeId, storeName),
      this.branding.replyToFor(ref.storeId),
      this.sender.resolveFrom(ref.companyId, ref.storeId, 'hello', storeName),
    ]);
    const res = await sendAsStore(this.resend.client, from, {
      to: ref.toEmail,
      replyTo,
      subject,
      html: html(brand),
      ...(attachments?.length ? { attachments } : {}),
    });
    // Resend refuses in the response, not by throwing.
    if (res?.error) throw new Error(res.error.message ?? 'Email not sent');
  }

  sendReceived(ref: StoreRef, data: Omit<ReturnReceivedTemplateData, 'brand'>) {
    return this.send(
      ref,
      data.storeName,
      returnReceivedSubject(data),
      (brand) => returnReceivedHtml({ ...data, brand }),
    );
  }

  /** With the return's credit notes attached (their PDFs). */
  sendProcessed(
    ref: StoreRef,
    data: Omit<ReturnProcessedTemplateData, 'brand'>,
    attachments?: { filename: string; path: string }[],
  ) {
    return this.send(
      ref,
      data.storeName,
      returnProcessedSubject(data),
      (brand) => returnProcessedHtml({ ...data, brand }),
      attachments,
    );
  }
}
