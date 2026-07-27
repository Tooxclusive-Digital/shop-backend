import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { feedbackHtml, FeedbackTemplateData } from '../templates/feedback.html';
import { FeedbackNotificationPayload } from '../../input/feedback-notification.type';

@Injectable()
export class FeedbackNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendFeedbackNotification(payload: FeedbackNotificationPayload) {
    const templateData: FeedbackTemplateData = {
      category: payload.category,
      message: payload.message,
      platform: payload.platform,
      companyId: payload.companyId,
      companyName: payload.companyName, // ← add
      submittedAt: payload.submittedAt,
    };

    try {
      await this.resend.client.emails.send({
        to: ['tylertooxclusive@gmail.com'],
        from: 'SalesCenta Feedback <noreply@salescenta.com>',
        subject: `[Feedback] ${payload.category} — ${payload.platform}`,
        html: feedbackHtml(templateData),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
