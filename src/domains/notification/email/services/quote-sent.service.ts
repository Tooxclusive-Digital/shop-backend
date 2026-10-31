import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  quoteSentHtml,
  QuoteSentTemplateData,
} from '../templates/quote-sent.html';
import { EmailBrandingService } from './email-branding.service';
import { EmailSenderService, sendAsStore } from './email-sender.service';

export type SendQuoteToCustomerEmailInput = QuoteSentTemplateData & {
  toEmail: string;
  /** Whose logo and colour the email carries, and whose domain it may
   *  send from (see VERIFIED_SENDING_DOMAINS). */
  companyId?: string | null;
  storeId?: string | null;
  /** Where the customer's reply goes: the store's email, else the sender's. */
  replyTo?: string | null;
};

/** The quote itself, emailed to the customer from the admin. */
@Injectable()
export class QuoteSentNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  async sendQuoteToCustomer(input: SendQuoteToCustomerEmailInput) {
    const { toEmail, replyTo, companyId, storeId, ...data } = input;
    const store = data.storeName.trim() || 'Store';
    const [brand, from] = await Promise.all([
      this.branding.forStore(storeId, store),
      this.sender.resolveFrom(companyId, storeId, 'hello', store),
    ]);

    await sendAsStore(this.resend.client, from, {
      to: toEmail,
      replyTo: replyTo || undefined,
      subject: `Quote ${data.quoteNumber} from ${store}`,
      html: quoteSentHtml({ ...data, storeName: store, brand }),
      attachments: [
        { filename: `quote-${data.quoteNumber}.pdf`, path: data.pdfUrl },
      ],
    });
  }
}
