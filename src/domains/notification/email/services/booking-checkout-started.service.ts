import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResendProvider } from '../resend.provider';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { bookingCheckoutStartedHtml } from '../templates/booking-checkout-started.html';
import { SendBookingCheckoutStartedEmailInput } from '../../input/booking-checkout-started.type';

// Sent the moment a booking checkout starts (slot held, order + pending
// payment created) — this is the guest's ONLY durable link back to
// /booking-checkout/:orderId if they close the tab before paying. Without
// it, an abandoned-but-recoverable booking has no way back in at all.
@Injectable()
export class BookingCheckoutStartedNotificationService {
  constructor(
    private readonly resend: ResendProvider,
    private readonly config: ConfigService,
    private readonly stores: StoresService,
  ) {}

  async sendBookingCheckoutStartedEmail(
    input: SendBookingCheckoutStartedEmailInput,
  ) {
    try {
      const storeUrl = input.storeId
        ? await this.stores.getPrimaryStoreUrl(input.companyId, input.storeId)
        : { url: null };

      const storefrontUrl =
        storeUrl.url ??
        this.config.get<string>('NEXT_STOREFRONT_URL') ??
        'https://lsahome.co';
      const paymentUrl = `${storefrontUrl}/booking-checkout/${input.orderId}`;

      await this.resend.client.emails.send({
        to: input.toEmail,
        from: 'noreply@salescenta.com',
        subject: `Complete your booking — ${input.serviceName}`,
        html: bookingCheckoutStartedHtml({
          orderNumber: input.orderNumber,
          serviceName: input.serviceName,
          startAt: input.startAt,
          amountDueMinor: input.amountDueMinor,
          currency: input.currency,
          isDeposit: input.isDeposit,
          storeName: input.storeName,
          paymentUrl,
        }),
      });
    } catch (error: any) {
      console.error('Failed to send booking checkout started email:', error);
      // Non-fatal — the booking/order/payment are already created; a
      // failed email shouldn't fail the checkout-start request itself.
    }
  }
}
