import { Injectable } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';

type SendOrderPaymentConfirmedEmailInput = {
  toEmail: string;
  orderNumber: string;
  amount: number | null;
  currency: string;
  method: 'bank_transfer' | 'gateway' | 'cash' | 'card_manual' | 'other';
  paidAt: string | null;
  storeName?: string;
};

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
