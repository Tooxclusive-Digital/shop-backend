import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { marketingOptInHtml } from '../templates/marketing-opt-in.html';
import { EmailSenderService, sendAsStore } from './email-sender.service';

@Injectable()
export class MarketingOptInNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly sender: EmailSenderService,
  ) {}

  async sendConfirmOptIn(input: {
    email: string;
    name: string;
    /** The store the customer knows, e.g. Serene rather than LSA Group. */
    storeName: string;
    confirmLink: string;
    logoUrl?: string | null;
    replyTo?: string;
    companyId?: string | null;
    storeId?: string | null;
  }) {
    try {
      const from = await this.sender.resolveFrom(
        input.companyId,
        input.storeId,
        'hello',
        input.storeName,
      );
      await sendAsStore(this.resend.client, from, {
        to: input.email,
        replyTo: input.replyTo,
        subject: `Would you like to hear from ${input.storeName}?`,
        html: marketingOptInHtml({
          name: input.name,
          companyName: input.storeName,
          confirmLink: input.confirmLink,
          logoUrl: input.logoUrl,
        }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
