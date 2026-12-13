import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { orderItems, orders } from 'src/infrastructure/drizzle/schema';
import { ResendProvider } from '../resend.provider';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { isFinishedOrder } from 'src/domains/commerce/orders/order-status-rules';
import {
  orderPaymentConfirmedHtml,
  orderPaymentConfirmedSubject,
} from '../templates/order-payment-confirmed.html';
import { SendOrderPaymentConfirmedEmailInput } from '../../input/order-payment-confirmed.type';
import { EmailSenderService, sendAsStore } from './email-sender.service';
import { EmailBrandingService } from './email-branding.service';
import { describeBundlePicks } from 'src/domains/catalog/utils/bundle-selections';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import {
  ensureTrackingCode,
  formatTrackingCode,
} from 'src/domains/commerce/deliveries/tracking/tracking-code';

/**
 * Whether the customer already has the goods. The goods have gone on a
 * finished order, and a till sale leaves with the customer: the email goes
 * out before the till marks it fulfilled, so the status alone can't say. A
 * till sale that's being delivered, or Payment First (which waits for
 * dispatch), is still to come.
 */
export function goodsHandedOver(order: {
  status: string;
  channel: string | null;
  fulfillmentModel: string | null;
  deliveryMethod: string | null;
}) {
  if (isFinishedOrder(order.status)) return true;
  return (
    order.channel === 'pos' &&
    order.fulfillmentModel !== 'payment_first' &&
    order.deliveryMethod !== 'shipping'
  );
}

@Injectable()
export class OrderPaymentConfirmedNotificationService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly resend: ResendProvider,
    private readonly stores: StoresService,
    private readonly branding: EmailBrandingService,
    private readonly sender: EmailSenderService,
    private readonly settings: CompanySettingsService,
  ) {}

  async sendOrderPaymentConfirmedEmail(
    input: SendOrderPaymentConfirmedEmailInput,
  ) {
    try {
      // Each store has its own storefront domain (custom domain or
      // subdomain), never one shared URL: the env value and the
      // lsahome.co default this used to fall back on sent other stores'
      // customers to the wrong site. With no store URL, there's no button.
      const storeUrl = input.storeId
        ? await this.stores.getPrimaryStoreUrl(input.companyId, input.storeId)
        : { url: null };
      const base = storeUrl.url ? storeUrl.url.replace(/\/+$/, '') : null;
      const orderUrl = base ? `${base}/order/${input.orderId}` : null;
      const [brand, receipt, replyTo, from, tracking] = await Promise.all([
        this.branding.forStore(input.storeId, input.storeName),
        this.receiptLines(input.companyId, input.orderId),
        this.branding.replyToFor(input.storeId),
        this.sender.resolveFrom(
          input.companyId,
          input.storeId,
          'hello',
          input.storeName,
        ),
        this.tracking(input.companyId, input.storeId, input.orderId, base),
      ]);

      await sendAsStore(this.resend.client, from, {
        to: input.toEmail,
        replyTo,
        subject: orderPaymentConfirmedSubject({
          customerName: input.customerName,
          storeName: input.storeName,
        }),
        html: orderPaymentConfirmedHtml({
          orderNumber: input.orderNumber,
          amount: input.amount ?? 0,
          currency: input.currency,
          method: input.method,
          paidAt: input.paidAt,
          storeName: input.storeName,
          customerName: input.customerName,
          brand,
          ...receipt,
          orderUrl,
          receiptPdfUrl: input.receiptPdfUrl,
          ...tracking,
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

  /**
   * A delivery order's tracking number and Track page
   * (docs/deliveries/tracking.md), at stores with the Deliveries plugin
   * on. Nothing otherwise, and nothing if it can't be made: the payment
   * email still goes.
   */
  private async tracking(
    companyId: string,
    storeId: string | null | undefined,
    orderId: string,
    base: string | null,
  ): Promise<{ trackingCode?: string; trackUrl?: string | null }> {
    try {
      if (!storeId) return {};
      const [order] = await this.db
        .select({ method: orders.deliveryMethodType })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId)))
        .limit(1)
        .execute();
      if (order?.method !== 'shipping') return {};
      if (
        !(await this.settings.pluginUsableAtStore(
          companyId,
          'deliveries',
          storeId,
        ))
      ) {
        return {};
      }
      const code = await ensureTrackingCode(this.db, companyId, orderId);
      if (!code) return {};
      const shown = formatTrackingCode(code);
      return {
        trackingCode: shown,
        trackUrl: base ? `${base}/track/${shown}` : null,
      };
    } catch (error: any) {
      console.error('Could not add the tracking number:', error?.message);
      return {};
    }
  }

  /**
   * What was bought, for the receipt in the email. Amounts are the numeric
   * columns, in major units (naira); the *_minor columns aren't reliable on
   * older order lines.
   */
  private async receiptLines(companyId: string, orderId: string) {
    try {
      const [order] = await this.db
        .select({
          total: orders.total,
          shipping: orders.shippingTotal,
          discount: orders.discountTotal,
          deliveryMethod: orders.deliveryMethodType,
          status: orders.status,
          channel: orders.channel,
          fulfillmentModel: orders.fulfillmentModel,
        })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId)))
        .limit(1)
        .execute();
      if (!order) return {};
      const handedOver = goodsHandedOver(order);

      const lines = await this.db
        .select({
          name: orderItems.name,
          quantity: orderItems.quantity,
          total: orderItems.lineTotal,
          metadata: orderItems.metadata,
        })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId))
        .orderBy(asc(orderItems.createdAt))
        .execute()
        // A bundle line names what was picked inside it.
        .then((rows) =>
          rows.map(({ metadata, ...line }) => ({
            ...line,
            name: [line.name, describeBundlePicks({ metadata })]
              .filter(Boolean)
              .join(': '),
          })),
        );
      if (!lines.length) return { handedOver };

      // A Delivery row only when there was a delivery: "Free" on a till
      // sale or a pickup reads as if delivery had been part of the order.
      // Older orders have no method, so a fee alone still shows.
      const delivered =
        order.deliveryMethod === 'shipping' || Number(order.shipping) > 0;

      return {
        handedOver,
        items: lines,
        shipping: delivered ? order.shipping : null,
        discount: order.discount,
        orderTotal: order.total,
      };
    } catch (error: any) {
      // The receipt is a nice-to-have; the payment email still goes.
      console.error('Could not load receipt lines:', error?.message);
      return {};
    }
  }
}
