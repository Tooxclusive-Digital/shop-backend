import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  reviewRequestHtml,
  reviewRequestSubject,
} from '../templates/review-request.html';
import { EmailBrandingService } from './email-branding.service';
import { EmailSenderService, sendAsStore } from './email-sender.service';

export interface ReviewRequestEmailPayload {
  companyId: string;
  storeId: string | null;
  storeName: string;
  to: string;
  customerName?: string | null;
  kind: 'order' | 'appointment';
  reference: string;
  items: { name: string; imageUrl?: string | null }[];
  reviewUrl: string;
}

/** "How did we do?" with a link to rate what they bought or booked. */
@Injectable()
export class ReviewRequestNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  async sendReviewRequest(payload: ReviewRequestEmailPayload): Promise<void> {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(payload.storeId, payload.storeName),
      this.branding.replyToFor(payload.storeId),
      this.sender.resolveFrom(
        payload.companyId,
        payload.storeId,
        'hello',
        payload.storeName,
      ),
    ]);

    await sendAsStore(this.resend.client, from, {
      to: [payload.to],
      replyTo,
      subject: reviewRequestSubject(payload),
      html: reviewRequestHtml({
        storeName: payload.storeName,
        customerName: payload.customerName ?? null,
        kind: payload.kind,
        reference: payload.reference,
        items: payload.items,
        reviewUrl: payload.reviewUrl,
        brand,
      }),
    });
  }
}
