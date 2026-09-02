import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResendProvider } from '../resend.provider';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';
import { SendOrderPaymentConfirmedEmailInput } from '../../input/order-payment-confirmed.type';

@Injectable()
export class OrderPaymentConfirmedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly config: ConfigService,
    private readonly stores: StoresService,
  ) {}

  async sendOrderPaymentConfirmedEmail(
    input: SendOrderPaymentConfirmedEmailInput,
  ) {
    try {
      // Each store has its own storefront domain (custom domain or
      // subdomain) — never a single shared URL for the whole platform.
      const storeUrl = input.storeId
        ? await this.stores.getPrimaryStoreUrl(input.companyId, input.storeId)
        : { url: null };

      const storefrontUrl =
        storeUrl.url ??
        this.config.get<string>('NEXT_STOREFRONT_URL') ??
        'https://lsahome.co';
      const orderUrl = `${storefrontUrl}/order/${input.orderId}`;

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
          orderUrl,
          receiptPdfUrl: input.receiptPdfUrl,
        }),
        attachments: input.receiptPdfUrl
          ? [
              {
                filename: `receipt-${input.orderNumber}.pdf`,
                path: input.receiptPdfUrl,
              },
            ]
          : undefined,
      });
    } catch (error: any) {
      console.error('Failed to send order payment confirmed email:', error);
      throw error;
    }
  }
}
