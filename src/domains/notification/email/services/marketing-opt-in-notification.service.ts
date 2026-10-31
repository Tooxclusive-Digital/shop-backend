import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { marketingOptInHtml } from '../templates/marketing-opt-in.html';
import { storeFrom } from './email-sender.service';

@Injectable()
export class MarketingOptInNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendConfirmOptIn(
    email: string,
    name: string,
    companyName: string,
    confirmLink: string,
    logoUrl?: string | null,
    replyTo?: string,
  ) {
    try {
      await this.resend.client.emails.send({
        to: email,
        from: storeFrom(companyName),
        replyTo,
        subject: `Would you like to hear from ${companyName}?`,
        html: marketingOptInHtml({ name, companyName, confirmLink, logoUrl }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
