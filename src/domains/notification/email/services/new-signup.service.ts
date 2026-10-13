import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { newSignupAdminHtml } from '../templates/new-signup-notification.html';
import { PLATFORM_FROM } from './email-sender.service';

type SendNewSignupAdminEmailInput = {
  companyId: string;
  companyName: string;
  ownerName: string;
  ownerEmail: string;
  signedUpAt: string;
};

// Platform-team recipient for new-signup notifications. Not env-configured
// on purpose — this is a fixed internal address, not per-deployment config.
const PLATFORM_ADMIN_EMAIL = 'tylertooxclusive@gmail.com';

@Injectable()
export class NewSignupAdminNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendNewSignupAdminEmail(input: SendNewSignupAdminEmailInput) {
    try {
      await this.resend.client.emails.send({
        to: PLATFORM_ADMIN_EMAIL,
        from: PLATFORM_FROM,
        subject: `New signup — ${input.companyName}`,
        html: newSignupAdminHtml(input),
      });
    } catch (error: any) {
      console.error('Failed to send new signup admin email:', error);
    }
  }
}
