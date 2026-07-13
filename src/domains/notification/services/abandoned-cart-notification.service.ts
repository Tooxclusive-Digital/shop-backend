import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  abandonedCartHtml,
  AbandonedCartTemplateData,
} from '../templates/abandoned-cart.html';

export interface AbandonedCartEmailPayload {
  to: string;
  storeName: string;
  customerName?: string | null;
  cartTotal: string;
  currency: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string | null;
  }[];
  recoveryUrl: string;
  abandonedAt?: string | null;
}

@Injectable()
export class AbandonedCartNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendRecoveryEmail(payload: AbandonedCartEmailPayload): Promise<void> {
    const data: AbandonedCartTemplateData = {
      storeName: payload.storeName,
      customerName: payload.customerName ?? null,
      cartTotal: payload.cartTotal,
      currency: payload.currency,
      items: payload.items,
      recoveryUrl: payload.recoveryUrl,
      abandonedAt: payload.abandonedAt ?? null,
    };

    try {
      await this.resend.client.emails.send({
        to: [payload.to],
        from: `${payload.storeName} <noreply@salescenta.com>`,
        subject: `You left something in your cart`,
        html: abandonedCartHtml(data),
      });
    } catch (error: any) {
      console.error(
        '[AbandonedCartNotification] Failed to send:',
        error?.message,
      );
      throw error;
    }
  }
}
