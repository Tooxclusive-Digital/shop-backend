import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { quoteNotificationHtml } from '../templates/quote-notification.html';
import { QuoteNotificationPayload } from '../../input/quote-notification.type';
import { storeFrom } from './email-sender.service';

@Injectable()
export class QuoteNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendQuoteNotification(payload: QuoteNotificationPayload) {
    const safeStore = (payload.storeName ?? 'Store').trim() || 'Store';
    const safeItems = (payload.items ?? []).map((it) => ({
      name: (it.name ?? '').trim() || 'Item',
      quantity: it.quantity ?? 1,
    }));

    try {
      await this.resend.client.emails.send({
        to: Array.isArray(payload.to) ? payload.to : [payload.to],
        from: storeFrom(payload.fromName ?? safeStore),
        replyTo: `${(payload.customerName ?? '').trim() || payload.customerEmail} <${payload.customerEmail}>`,
        subject: `[${safeStore}] New quote request`,
        html: quoteNotificationHtml({
          storeName: safeStore,
          customerEmail: payload.customerEmail,
          customerName: payload.customerName ?? null,
          quoteId: payload.quoteId,
          customerNote: payload.customerNote ?? null,
          items: safeItems,
        }),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
