import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';
import { PaystackRefundsService } from 'src/domains/billing/payment/services/paystack-refunds.service';
import { getPlatformSecretKey } from 'src/domains/billing/payment/services/paystack-platform.config';
import { BillingPaystackService } from 'src/domains/subscriptions/services/billing-paystack.service';
import { SubscriptionWebhookService } from 'src/domains/subscriptions/services/subscription-webhook.service';
import { isSubscriptionCharge } from 'src/domains/subscriptions/services/paystack-auto-renew.service';
import { CheckoutCardPaymentService } from 'src/domains/commerce/checkout/checkout-card-payment.service';
import { WalletPayoutsService } from 'src/domains/billing/wallet/wallet-payouts.service';
import { BookingPaymentsService } from 'src/domains/booking/services/booking-payments.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REFUND_EVENTS = new Set([
  'refund.pending',
  'refund.processing',
  'refund.processed',
  'refund.failed',
]);
const TRANSFER_EVENTS = new Set([
  'transfer.success',
  'transfer.failed',
  'transfer.reversed',
]);

// Paystack sends metadata as an object, or as a JSON string when it was set as one.
function metadataOf(data: any): Record<string, any> {
  let metadata = data?.metadata;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return {};
    }
  }
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata
    : {};
}

/**
 * The one webhook URL on SalesCenta's Paystack account. Paystack allows one
 * per account, and plan billing and every split merchant's storefront share
 * the account, so each event is routed here by what it carries.
 *
 * Only the signature is trusted. Order and payment-link charges are looked
 * up again with Paystack using the owning store's credentials before
 * anything is recorded, since a charge's metadata is whatever the payer
 * gave it.
 */
@Controller('webhooks/paystack')
export class PaystackWebhookController extends BaseController {
  private readonly logger = new Logger(PaystackWebhookController.name);

  constructor(
    private readonly billingPaystack: BillingPaystackService,
    private readonly billing: SubscriptionWebhookService,
    private readonly paystack: PaystackService,
    private readonly paymentLinks: PaymentLinksService,
    private readonly refunds: PaystackRefundsService,
    private readonly cardPayments: CheckoutCardPaymentService,
    private readonly walletPayouts: WalletPayoutsService,
    private readonly bookingPayments: BookingPaymentsService,
  ) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('x-paystack-signature') signature: string,
  ) {
    const rawBody: Buffer | undefined = req.rawBody;
    if (!rawBody?.length) {
      this.logger.warn('[PaystackWebhook] Empty body; acknowledging');
      return { received: true };
    }

    // Declined, not acknowledged: a forgery isn't ours to accept, and if our
    // own key is misconfigured Paystack keeps retrying until it's fixed.
    if (!this.signedByUs(rawBody, signature)) {
      this.logger.warn(
        '[PaystackWebhook] Rejected an unsigned or forged delivery',
      );
      throw new BadRequestException('Invalid Paystack webhook signature');
    }

    const event = JSON.parse(rawBody.toString('utf8'));

    // Acknowledged even when handling fails. A retry replays the same
    // failure, and a card payment missed here is picked up by the
    // reconcile sweep within the hour.
    try {
      await this.route(event);
    } catch (err) {
      this.logger.error(
        `[PaystackWebhook] ${event?.event} ${event?.data?.reference ?? ''} failed`,
        err instanceof Error ? err.stack : String(err),
      );
    }

    return { received: true };
  }

  // Billing and the storefronts are one Paystack account, so either configured key should sign every event.
  private signedByUs(rawBody: Buffer, signature: string): boolean {
    if (this.billingPaystack.validateWebhookSignature(rawBody, signature)) {
      return true;
    }
    try {
      return this.paystack.validateWebhookSignature(
        rawBody,
        signature,
        getPlatformSecretKey(),
      );
    } catch {
      return false;
    }
  }

  private async route(event: any): Promise<void> {
    const type: unknown = event?.event;
    const data = event?.data ?? {};
    if (typeof type !== 'string') return;

    if (REFUND_EVENTS.has(type)) {
      await this.refunds.recordRefundEvent({
        transactionReference:
          data.transaction_reference ?? data.transaction?.reference ?? '',
        status: type.replace('refund.', ''),
        amountMinor: typeof data.amount === 'number' ? data.amount : null,
        currency: data.currency ?? null,
        refundReference: data.reference ?? null,
      });
      return;
    }

    // Transfers from SalesCenta's balance: wallet payouts to merchants. The
    // service checks each one with Paystack before acting on it.
    if (TRANSFER_EVENTS.has(type)) {
      await this.walletPayouts.handleTransferEvent(type, data);
      return;
    }

    // Paystack subscription and invoice events: plan auto-renewal. No
    // storefront uses Paystack subscriptions.
    if (type.startsWith('subscription.') || type.startsWith('invoice.')) {
      await this.billing.handleEvent(event);
      return;
    }

    if (type !== 'charge.success') {
      this.logger.debug(`[PaystackWebhook] Ignoring ${type}`);
      return;
    }

    const metadata = metadataOf(data);
    const reference: string =
      typeof data.reference === 'string' ? data.reference : '';

    // Plan purchases and credit top-ups, which billing checks for itself.
    if (
      metadata.type === 'subscription_payment' ||
      metadata.type === 'credit_topup'
    ) {
      await this.billing.handleEvent({ ...event, data: { ...data, metadata } });
      return;
    }

    const linkId =
      metadata.paymentLinkId ?? /^pl_([0-9a-f-]{36})_/.exec(reference)?.[1];
    if (linkId) {
      const link = UUID.test(String(linkId))
        ? await this.paymentLinks.getByIdRaw(String(linkId))
        : null;
      if (!link) {
        this.logger.warn(
          `[PaystackWebhook] ${reference} names payment link ${linkId}, which doesn't exist`,
        );
        return;
      }
      await this.paymentLinks.confirmPaystackPayment(
        link,
        reference,
        'webhook',
        event.id != null ? String(event.id) : null,
      );
      return;
    }

    // A storefront card payment: its order is created from the checkout once confirmed.
    if (metadata.attemptId) {
      const outcome = UUID.test(String(metadata.attemptId))
        ? await this.cardPayments.confirmById(String(metadata.attemptId))
        : null;
      this.logger.log(
        `[PaystackWebhook] ${reference} for checkout payment ${metadata.attemptId}: ${outcome?.state ?? 'no such payment'}`,
      );
      return;
    }

    // Paying to book (the booking themes): confirms the held booking.
    if (metadata.bookingAttemptId) {
      const outcome = UUID.test(String(metadata.bookingAttemptId))
        ? await this.bookingPayments.confirmById(
            String(metadata.bookingAttemptId),
          )
        : null;
      this.logger.log(
        `[PaystackWebhook] ${reference} for booking payment ${metadata.bookingAttemptId}: ${outcome?.state ?? 'no such payment'}`,
      );
      return;
    }

    // A renewal charged by a Paystack subscription (plan auto-renewal),
    // marked by Paystack's own invoice_action metadata. Checked last, after
    // every storefront branch, so checkout, link and booking charges route
    // exactly as they did before auto-renewal existed.
    if (isSubscriptionCharge(metadata)) {
      await this.billing.handleEvent({ ...event, data: { ...data, metadata } });
      return;
    }

    this.logger.debug(
      `[PaystackWebhook] charge.success ${reference} isn't a checkout, booking, link or plan payment`,
    );
  }
}
