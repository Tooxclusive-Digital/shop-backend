import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { supportAccessConsentHtml } from '../templates/support-access-consent.html';

@Injectable()
export class SupportAccessEmailService {
  constructor(private readonly resend: ResendProvider) {}

  async sendConsentRequest(params: {
    email: string;
    name: string;
    reason: string;
    approveUrl: string;
    denyUrl: string;
  }) {
    try {
      await this.resend.client.emails.send({
        to: params.email,
        from: 'hello@salescenta.com',
        // Named as a request rather than a notification: the merchant has
        // to do something, and a subject that reads as informational gets
        // left unopened.
        subject: 'Can we access your store to help?',
        html: supportAccessConsentHtml({
          name: params.name,
          reason: params.reason,
          approveUrl: params.approveUrl,
          denyUrl: params.denyUrl,
        }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
