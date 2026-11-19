import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import {
  chatWaitingHtml,
  ChatWaitingTemplateData,
} from '../templates/chat-waiting.html';
import { storeFrom } from './email-sender.service';

/** "A customer is waiting in Chats", to the store's email list. */
@Injectable()
export class ChatWaitingEmailService {
  constructor(private readonly resend: ResendProvider) {}

  async send(to: string[], data: ChatWaitingTemplateData) {
    if (!to.length) return;
    const who = data.customerName || 'A visitor';
    await this.resend.client.emails.send({
      to,
      from: storeFrom(data.storeName),
      subject: `[${data.storeName}] ${who} is waiting in Chats`,
      html: chatWaitingHtml(data),
    });
  }
}
