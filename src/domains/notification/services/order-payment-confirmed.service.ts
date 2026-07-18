import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';
import { SendOrderPaymentConfirmedEmailInput } from '../input/order-payment-confirmed.type';

@Injectable()
export class OrderPaymentConfirmedNotificationService {
  constructor(private readonly resend: ResendProvider) {}

  async sendOrderPaymentConfirmedEmail(
    input: SendOrderPaymentConfirmedEmailInput,
  ) {
    try {
      await this.resend.client.emails.send({
        to: input.toEmail,
        from: 'noreply@salescenta.com',
        subject: `Payment Confirmed — Order ${input.orderNumber}`,
        html: orderPaymentConfirmedHtml({
          orderNumber: input.orderNumber,
          amount: input.amount ?? 0,
          currency: input.currency,
          method: input.method,
          paidAt: input.paidAt,
          storeName: input.storeName,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send order payment confirmed email:', error);
      throw error;
    }
  }
}
