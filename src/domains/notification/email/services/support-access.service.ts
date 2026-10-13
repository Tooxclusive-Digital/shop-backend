import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { supportAccessConsentHtml } from '../templates/support-access-consent.html';
import { supportAccessDecidedHtml } from '../templates/support-access-decided.html';
import { PLATFORM_FROM } from './email-sender.service';

@Injectable()
export class SupportAccessEmailService {
  constructor(private readonly resend: ResendProvider) {}

  async sendConsentRequest(params: {
    email: string;
    name: string;
    reason: string;
    reviewUrl: string;
  }) {
    try {
      await this.resend.client.emails.send({
        to: params.email,
        from: PLATFORM_FROM,
        // Named as a request rather than a notification: the merchant has
        // to do something, and a subject that reads as informational gets
        // left unopened.
        subject: 'Can we access your store to help?',
        html: supportAccessConsentHtml({
          name: params.name,
          reason: params.reason,
          reviewUrl: params.reviewUrl,
        }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }

  /**
   * Tells the requesting operator what the merchant decided.
   *
   * Without this, support has no way to know a request was answered —
   * a merchant approving at 11pm would sit unnoticed until someone
   * happened to look, and the 24-hour window would be burning.
   */
  async sendDecision(params: {
    email: string;
    name: string;
    merchantName: string;
    storeName: string;
    reason: string;
    approved: boolean;
    expiresAt?: string;
  }) {
    try {
      await this.resend.client.emails.send({
        to: params.email,
        from: PLATFORM_FROM,
        subject: params.approved
          ? `${params.merchantName} approved your access request`
          : `${params.merchantName} declined your access request`,
        html: supportAccessDecidedHtml(params),
      });
    } catch (error: any) {
      // Logged, not thrown: the merchant's decision is already recorded,
      // and failing their request because our own notification bounced
      // would be the wrong way round.
      console.error('support-access decision email failed', error);
    }
  }
}
