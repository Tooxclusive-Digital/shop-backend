import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  quoteSentHtml,
  QuoteSentTemplateData,
} from '../templates/quote-sent.html';

export type SendQuoteToCustomerEmailInput = QuoteSentTemplateData & {
  toEmail: string;
  /** Where the customer's reply goes: the store's email, else the sender's. */
  replyTo?: string | null;
};

/** The quote itself, emailed to the customer from the admin. */
@Injectable()
export class QuoteSentNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendQuoteToCustomer(input: SendQuoteToCustomerEmailInput) {
    const { toEmail, replyTo, ...data } = input;
    const store = data.storeName.trim() || 'Store';

    await this.resend.client.emails.send({
      to: toEmail,
      from: `${store} <hello@salescenta.com>`,
      replyTo: replyTo || undefined,
      subject: `Quote ${data.quoteNumber} from ${store}`,
      html: quoteSentHtml({ ...data, storeName: store }),
      attachments: [
        { filename: `quote-${data.quoteNumber}.pdf`, path: data.pdfUrl },
      ],
    });
  }
}
