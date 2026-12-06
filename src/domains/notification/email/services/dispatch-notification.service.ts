// dispatch-notification.service.ts
import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { requestDispatchHtml } from '../templates/request-dispatch.html';
import { RequestDispatchEmailInput } from '../../input/dispatch-notification.type';
import { PLATFORM_FROM } from './email-sender.service';

@Injectable()
export class DispatchNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendRequestDispatchEmail(input: RequestDispatchEmailInput) {
    try {
      await this.resend.client.emails.send({
        to: input.toEmail,
        from: PLATFORM_FROM,
        subject: `Dispatch Request — Order ${input.orderNumber}`,
        html: requestDispatchHtml({
          orderNumber: input.orderNumber,
          orderId: input.orderId,
          customerName: input.customerName,
          itemCount: input.itemCount,
          total: input.total,
          currency: input.currency,
          requestedBy: input.requestedBy,
          storeName: input.storeName,
          shippingAddress: input.shippingAddress,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send request dispatch email:', error);
      throw error;
    }
  }
}
