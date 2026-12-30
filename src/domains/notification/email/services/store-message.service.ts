import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { storeMessageHtml } from '../templates/store-message.html';
import { EmailBrandingService } from './email-branding.service';
import { EmailSenderService, sendAsStore } from './email-sender.service';

export interface StoreMessagePayload {
  companyId: string;
  storeId: string;
  storeName: string;
  to: string;
  subject: string;
  message: string;
  button?: { label: string; href: string } | null;
  because: string;
}

/** A short message from a store to one of its customers. */
@Injectable()
export class StoreMessageService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  /** Throws when it didn't go, so the caller can say so. */
  async send(p: StoreMessagePayload): Promise<void> {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(p.storeId, p.storeName),
      this.branding.replyToFor(p.storeId),
      this.sender.resolveFrom(p.companyId, p.storeId, 'hello', p.storeName),
    ]);
    const res = await sendAsStore(this.resend.client, from, {
      to: [p.to],
      replyTo,
      subject: p.subject,
      html: storeMessageHtml({ ...p, brand }),
    });
    // Resend answers a refused send rather than throwing.
    if (res?.error) throw new Error(res.error.message ?? 'Resend error');
  }
}
