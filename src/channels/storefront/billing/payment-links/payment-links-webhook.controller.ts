import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  chargePaysLink,
  PaymentLinksService,
} from 'src/domains/billing/payment-links/payment-links.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';
import { PaystackRefundsService } from 'src/domains/billing/payment/services/paystack-refunds.service';

@Controller('webhooks/paystack/payment-links')
export class PaymentLinksWebhookController extends BaseController {
  private readonly logger = new Logger(PaymentLinksWebhookController.name);

  constructor(
    private readonly paymentLinks: PaymentLinksService,
    private readonly paystack: PaystackService,
    private readonly refunds: PaystackRefundsService,
  ) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('x-paystack-signature') signature: string,
  ) {
    const rawBody: Buffer = req.rawBody;

    // Paystack retries anything that isn't a 200 — every 3 minutes for the
    // first 4 tries then hourly for 72 hours in live, hourly for 10 hours in
    // test. So an unparseable body, a missing one, or a handler that throws
    // must still be acknowledged: none of those get better on a retry, and
    // letting them surface turns one bad event into three days of identical
    // failures. Only the work inside is guarded — a genuinely invalid
    // signature is still declined below, silently, as before.
    if (!rawBody?.length) {
      this.logger.warn('[PaymentLinksWebhook] empty body — acknowledging');
      return { received: true };
    }

    // Note: a body that isn't valid JSON never reaches here — Fastify's
    // content-type parser (main.ts) rejects it with a 400 first. That's
    // global behaviour and not worth special-casing for webhooks, since
    // Paystack signs well-formed JSON; the realistic failure is the handler
    // below throwing on a payload that parsed fine.
    const event = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      id?: string;
      data?: Record<string, any>;
    };

    // Refunds arrive against the ORIGINAL transaction rather than a payment
    // link, so they're routed before the payment-link resolution below.
    // Signature can't be checked first here for the same reason it can't be
    // for charges — the store's secret isn't known until the payment is
    // found — so this only reads, and only into our own records.
    if (
      event?.event === 'refund.processed' ||
      event?.event === 'refund.failed' ||
      event?.event === 'refund.pending' ||
      event?.event === 'refund.processing'
    ) {
      try {
        const refund = event.data ?? {};
        await this.refunds.recordRefundEvent({
          transactionReference:
            refund.transaction_reference ?? refund.transaction?.reference ?? '',
          status: event.event.replace('refund.', ''),
          amountMinor: typeof refund.amount === 'number' ? refund.amount : null,
          currency: refund.currency ?? null,
          refundReference: refund.reference ?? null,
        });
      } catch (err) {
        this.logger.error(
          '[PaymentLinksWebhook] failed to record refund event',
          err instanceof Error ? err.stack : String(err),
        );
      }
      return { received: true };
    }

    // Only handle successful charges
    if (event?.event !== 'charge.success') {
      return { received: true };
    }

    const data = event.data ?? {};
    const reference: string = data.reference ?? '';
    const metadata = data.metadata ?? {};

    // reference format: pl_{linkId}_{random}
    const paymentLinkId: string | null =
      metadata.paymentLinkId ?? this.extractLinkId(reference);

    if (!paymentLinkId) return { received: true };

    const link = await this.paymentLinks.getByIdRaw(paymentLinkId);
    if (!link) return { received: true };

    // Validate HMAC signature now that we have the store's secret
    const isValid = await this.paystack.validateWebhookForStore(
      rawBody,
      signature,
      link.companyId,
      link.storeId,
    );

    if (!isValid) return { received: true };

    const amountMinor =
      typeof data.amount === 'number'
        ? data.amount
        : Math.round(Number(data.amount ?? 0));

    // On the shared platform account the signature only proves Paystack sent this, not that it was paid for this link.
    if (
      !chargePaysLink(link, {
        reference,
        metadata,
        amountMinor,
        currency: data.currency ?? null,
      })
    ) {
      this.logger.error(
        `[PaymentLinksWebhook][ALERT] ${reference} (${data.currency} ${amountMinor}) doesn't match link ${link.id}; not recording it`,
      );
      return { received: true };
    }

    // Acknowledged even if recording fails. The charge is real and already
    // settled at Paystack; a retry would replay the same event into the same
    // failure. The log is where a missed payment belongs, not a 72-hour
    // retry loop against a merchant's store.
    try {
      await this.paystack.assertPaidToCompany(link.companyId, data);
      await this.paymentLinks.recordPayment({
        linkId: link.id,
        companyId: link.companyId,
        storeId: link.storeId,
        providerRef: reference,
        providerEventId: event.id ?? null,
        amountMinor,
        currency: data.currency ?? link.currency,
        paidAt: data.paid_at ?? null,
        email: data.customer?.email ?? null,
        meta: {
          channel: data.channel ?? null,
          gatewayResponse: data.gateway_response ?? null,
          authorization: data.authorization ?? null,
          customer: data.customer ?? null,
        },
      });
    } catch (err) {
      this.logger.error(
        `[PaymentLinksWebhook] failed to record payment for link ${link.id} (ref ${reference})`,
        err instanceof Error ? err.stack : String(err),
      );
    }

    return { received: true };
  }

  private extractLinkId(reference: string): string | null {
    // pl_{uuid}_{random}  →  extract uuid
    const match = reference.match(/^pl_([0-9a-f-]{36})_/);
    return match?.[1] ?? null;
  }
}
