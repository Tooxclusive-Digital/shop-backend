import { Injectable } from '@nestjs/common';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { ResendProvider } from '../resend.provider';
import {
  abandonedCartHtml,
  abandonedCartSubject,
  AbandonedCartTemplateData,
} from '../templates/abandoned-cart.html';
import { AbandonedCartEmailPayload } from '../../input/abandoned-cart-email.type';
import { EmailBrandingService } from './email-branding.service';
import { EmailSenderService, sendAsStore } from './email-sender.service';

@Injectable()
export class AbandonedCartNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly stores: StoresService,
    private readonly sender: EmailSenderService,
  ) {}

  async sendRecoveryEmail(payload: AbandonedCartEmailPayload): Promise<void> {
    const [look, recoveryUrl, replyTo, from] = await Promise.all([
      this.branding.newsletterFor(payload.storeId, payload.storeName),
      this.recoveryUrlFor(payload),
      this.branding.replyToFor(payload.storeId),
      this.sender.resolveFrom(
        payload.companyId,
        payload.storeId,
        'hello',
        payload.storeName,
      ),
    ]);

    const data: AbandonedCartTemplateData = {
      storeName: payload.storeName,
      look,
      customerName: payload.customerName ?? null,
      cartTotal: payload.cartTotal,
      currency: payload.currency,
      items: payload.items,
      recoveryUrl,
      abandonedAt: payload.abandonedAt ?? null,
    };

    try {
      await sendAsStore(this.resend.client, from, {
        to: [payload.to],
        replyTo,
        subject: abandonedCartSubject(payload.storeName),
        html: await abandonedCartHtml(data),
      });
    } catch (error: any) {
      console.error(
        '[AbandonedCartNotification] Failed to send:',
        error?.message,
      );
      throw error;
    }
  }

  /**
   * The cart lives on the store's own domain, so the link must too: a
   * single storefront URL from the environment can only ever be right for
   * one store (the same bug fixed for payment links and order emails).
   */
  private async recoveryUrlFor(payload: AbandonedCartEmailPayload) {
    if (!payload.storeId || !payload.companyId || !payload.recoveryToken) {
      return payload.recoveryUrl;
    }
    try {
      const { url } = await this.stores.getPrimaryStoreUrl(
        payload.companyId,
        payload.storeId,
      );
      if (!url) return payload.recoveryUrl;
      return `${url.replace(/\/+$/, '')}/cart/recover?token=${encodeURIComponent(payload.recoveryToken)}`;
    } catch {
      return payload.recoveryUrl;
    }
  }
}
