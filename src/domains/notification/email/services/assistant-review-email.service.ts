import { Injectable, Logger } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  AssistantReviewTemplateData,
  assistantReviewHtml,
  assistantReviewSubject,
} from '../templates/assistant-review.html';
import { PLATFORM_FROM } from './email-sender.service';

// The SalesCenta team's inbox for the AI Assistant review (Tyler,
// 2026-11-22). A fixed internal address, not per-deployment config.
const REVIEW_TO = 'support@salescenta.com';

/** The morning AI Assistant review, to the SalesCenta team. */
@Injectable()
export class AssistantReviewEmailService {
  private readonly logger = new Logger(AssistantReviewEmailService.name);

  constructor(private readonly resend: ResendProvider) {}

  async send(data: AssistantReviewTemplateData) {
    // The provider adds the plain-text part.
    await this.resend.client.emails.send({
      to: REVIEW_TO,
      from: PLATFORM_FROM,
      subject: `${assistantReviewSubject(data)} (${data.day})`,
      html: assistantReviewHtml(data),
    });
    this.logger.log(
      `Sent the AI Assistant review for ${data.day}: ${data.flaggedCount} flagged`,
    );
  }
}
