import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  deliveryAlertHtml,
  deliveryAlertSubject,
  DeliveryAlertTemplateData,
} from '../templates/delivery-alert.html';
import {
  deliveryDoneHtml,
  deliveryDoneSubject,
  DeliveryDoneTemplateData,
} from '../templates/delivery-done.html';
import {
  deliveryOutHtml,
  deliveryOutSubject,
  DeliveryOutTemplateData,
} from '../templates/delivery-out.html';
import { EmailBrandingService } from './email-branding.service';
import {
  EmailSenderService,
  sendAsStore,
  storeFrom,
} from './email-sender.service';

type StoreRef = { companyId: string; storeId: string; toEmail: string };

/**
 * Deliveries by the store's own riders (docs/deliveries/plan.md): the
 * customer's two emails, from the store, and the riders' alerts.
 */
@Injectable()
export class DeliveryEmailsService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
  ) {}

  /** "On its way", with the code. Throws, so the caller can tell the rider. */
  async sendOutForDelivery(
    ref: StoreRef,
    data: Omit<DeliveryOutTemplateData, 'brand'>,
  ) {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(ref.storeId, data.storeName),
      this.branding.replyToFor(ref.storeId),
      this.sender.resolveFrom(
        ref.companyId,
        ref.storeId,
        'hello',
        data.storeName,
      ),
    ]);
    const res = await sendAsStore(this.resend.client, from, {
      to: ref.toEmail,
      replyTo,
      subject: deliveryOutSubject(data),
      html: deliveryOutHtml({ ...data, brand }),
    });
    // Resend refuses in the response, not by throwing.
    if (res?.error) throw new Error(res.error.message ?? 'Email not sent');
  }

  async sendDelivered(
    ref: StoreRef,
    data: Omit<DeliveryDoneTemplateData, 'brand'>,
  ) {
    const [brand, replyTo, from] = await Promise.all([
      this.branding.forStore(ref.storeId, data.storeName),
      this.branding.replyToFor(ref.storeId),
      this.sender.resolveFrom(
        ref.companyId,
        ref.storeId,
        'hello',
        data.storeName,
      ),
    ]);
    const res = await sendAsStore(this.resend.client, from, {
      to: ref.toEmail,
      replyTo,
      subject: deliveryDoneSubject(data),
      html: deliveryDoneHtml({ ...data, brand }),
    });
    if (res?.error) throw new Error(res.error.message ?? 'Email not sent');
  }

  /** To riders. Their email choice is applied by the caller. */
  async sendAlert(to: string[], data: DeliveryAlertTemplateData) {
    // One each, so nobody sees the others' addresses.
    const html = deliveryAlertHtml(data);
    await Promise.allSettled(
      [...new Set(to)].map((address) =>
        this.resend.client.emails.send({
          to: address,
          from: storeFrom(data.storeName),
          subject: deliveryAlertSubject(data),
          html,
        }),
      ),
    );
  }
}
