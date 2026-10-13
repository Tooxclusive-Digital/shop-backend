import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { orderPaidAdminHtml } from '../templates/order-paid-notification.html';
import { SendOrderPaidAdminEmailInput } from '../../input/order-paid.type';
import { PLATFORM_FROM } from './email-sender.service';

@Injectable()
export class OrderPaidAdminNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendOrderPaidAdminEmail(input: SendOrderPaidAdminEmailInput) {
    try {
      const orderUrl = process.env.CLIENT_DASHBOARD_URL
        ? `${process.env.CLIENT_DASHBOARD_URL}/sales/orders/${input.orderId}`
        : undefined;

      await this.resend.client.emails.send({
        to: input.toEmail,
        from: PLATFORM_FROM,
        subject: `Payment Confirmed — Order ${input.reference}`,
        html: orderPaidAdminHtml({
          orderId: input.orderId,
          reference: input.reference,
          amount: input.amount ?? 0,
          currency: input.currency,
          channel: input.channel,
          paidAt: input.paidAt,
          storeName: input.storeName,
          orderUrl,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send order paid admin email:', error);
      throw error;
    }
  }
}
