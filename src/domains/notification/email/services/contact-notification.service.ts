import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  contactNotificationHtml,
  ContactNotificationTemplateData,
} from '../templates/contact-notification.html';
import { ContactNotificationPayload } from '../../input/contact-notification.type';
import { storeFrom } from './email-sender.service';

@Injectable()
export class ContactNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendContactNotification(payload: ContactNotificationPayload) {
    const safeSubject = (payload.subject ?? '').trim() || 'New contact message';
    const safeStore = (payload.storeName ?? 'Contact').trim() || 'Contact';

    const templateData: ContactNotificationTemplateData = {
      storeName: safeStore,
      createdAt: payload.createdAt ?? null,
      customerName: payload.customerName ?? null,
      customerEmail: payload.customerEmail,
      phone: payload.phone ?? null,
      company: payload.company ?? null,
      subject: safeSubject,
      message: payload.message,
      adminUrl: payload.adminUrl ?? null,
    };

    try {
      await this.resend.client.emails.send({
        to: Array.isArray(payload.to) ? payload.to : [payload.to],
        from: storeFrom(payload.fromName ?? safeStore),
        replyTo: `${(payload.customerName ?? '').trim() || payload.customerEmail} <${payload.customerEmail}>`,
        subject: `[${safeStore}] ${safeSubject}`,
        html: contactNotificationHtml(templateData),
      });
    } catch (error: any) {
      console.error(error);
      throw error;
    }
  }
}
