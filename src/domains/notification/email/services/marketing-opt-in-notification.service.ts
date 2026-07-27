import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { marketingOptInHtml } from '../templates/marketing-opt-in.html';

@Injectable()
export class MarketingOptInNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendConfirmOptIn(
    email: string,
    name: string,
    companyName: string,
    confirmLink: string,
    logoUrl?: string | null,
  ) {
    try {
      await this.resend.client.emails.send({
        to: email,
        from: `${companyName} <noreply@salescenta.com>`,
        subject: `Would you like to hear from ${companyName}?`,
        html: marketingOptInHtml({ name, companyName, confirmLink, logoUrl }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
