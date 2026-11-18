// src/channels/admin/subscriptions/subscriptions.controller.ts
import {
  SetMetadata,
  Body,
  Controller,
  Get,
  Post,
  Param,
  RawBodyRequest,
  Req,
  Res,
  Headers,
  Ip,
  UseGuards,
  HttpCode,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { SubscriptionInvoicePdfService } from 'src/domains/subscriptions/invoices/subscription-invoice-pdf.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { SubscriptionPlansService } from 'src/domains/subscriptions/services/subscription-plans.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { CreditTopupService } from 'src/domains/subscriptions/services/credit-topup.service';
import { SubscriptionWebhookService } from 'src/domains/subscriptions/services/subscription-webhook.service';
import { SubscriptionInvoicesService } from 'src/domains/subscriptions/services/subscription-invoices.service';
import { SubscriptionPaymentService } from 'src/domains/subscriptions/services/subscription-payment.service';
import {
  CancelSubscriptionDto,
  InitiateTopupDto,
  InitiateSubscriptionDto,
  RenewSubscriptionDto,
  VerifyTopupDto,
} from './dto/subscriptions.dto';
import { Request } from 'express';
import { BillingSummaryService } from 'src/domains/subscriptions/services/billing-summary.service';
import { PaystackAutoRenewService } from 'src/domains/subscriptions/services/paystack-auto-renew.service';

@Controller('subscriptions')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController extends BaseController {
  constructor(
    private readonly plans: SubscriptionPlansService,
    private readonly products: ProductsService,
    private readonly locations: InventoryLocationsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly topup: CreditTopupService,
    private readonly invoices: SubscriptionInvoicesService,
    private readonly subscriptionPayment: SubscriptionPaymentService,
    private readonly billingSummary: BillingSummaryService,
    private readonly invoicePdf: SubscriptionInvoicePdfService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {
    super();
  }

  // ── Plans ─────────────────────────────────────────────────
  @Get('plans')
  getPlans() {
    return this.plans.getAll();
  }

  // ── Current subscription ──────────────────────────────────
  @Get('me')
  async getMySubscription(@CurrentUser() user: User) {
    // Both flags ride along on a call the admin already makes before
    // rendering its sidebar, rather than adding requests of their own to
    // every page. Not folded into getWithPlan: five other callers use
    // that and none of them wants these lookups.
    //
    // hasMultipleLocations drives Transfers, which the plan gate alone
    // cannot decide — multiLocation says the feature is available, not
    // that there is anywhere to move stock to.
    const [subscription, hasProducts, hasMultipleLocations] = await Promise.all(
      [
        this.subscriptions.getWithPlan(user.companyId),
        this.products.hasAnyProduct(user.companyId),
        this.locations.hasMultipleLocations(user.companyId),
      ],
    );

    // The stored card is only for charging from the backend.
    const { paystackAuthorizationCode: _card, ...rest } = (subscription ??
      {}) as Record<string, unknown>;
    return { ...rest, hasProducts, hasMultipleLocations };
  }

  // ── Cancel subscription ───────────────────────────────────
  @Post('cancel')
  @SetMetadata('permissions', ['subscription.manage'])
  async cancelSubscription(
    @CurrentUser() user: User,
    @Body() body: CancelSubscriptionDto,
  ) {
    // Paystack first, so a cancelled plan is never charged again. If it
    // can't be stopped now, the code is kept and the daily sweep retries.
    await this.autoRenew.disableForCompany(user.companyId, 'cancelled');
    return this.subscriptions.cancel(user.companyId, body.reason);
  }

  // ── Paystack auto-renewal ─────────────────────────────────
  @Get('auto-renew')
  @SetMetadata('permissions', ['subscription.read'])
  getAutoRenew(@CurrentUser() user: User) {
    return this.autoRenew.status(user.companyId);
  }

  @Post('auto-renew/off')
  @SetMetadata('permissions', ['subscription.manage'])
  async turnAutoRenewOff(@CurrentUser() user: User) {
    await this.autoRenew.turnOff(user.companyId);
    return this.billingSummary.get(user.companyId);
  }

  @Post('auto-renew/on')
  @SetMetadata('permissions', ['subscription.manage'])
  async turnAutoRenewOn(@CurrentUser() user: User) {
    await this.autoRenew.turnOn(user.companyId);
    return this.billingSummary.get(user.companyId);
  }

  // Fetched on click: the link expires after 24 hours.
  @Post('paystack/manage-link')
  @SetMetadata('permissions', ['subscription.manage'])
  async getManageLink(@CurrentUser() user: User) {
    return { link: await this.autoRenew.manageLink(user.companyId) };
  }

  // ── Initiate plan subscription ────────────────────────────
  @Post('initiate')
  @SetMetadata('permissions', ['subscription.manage'])
  initiateSubscription(
    @CurrentUser() user: User,
    @Body() body: InitiateSubscriptionDto,
    @Ip() ip: string,
  ) {
    return this.subscriptionPayment.initiate(
      user.companyId,
      user.email,
      body.planId,
      body.billingCycle,
      body.callbackUrl,
      { id: user.id, ip },
      body.autoRenew,
    );
  }

  // ── Verify subscription ───────────────────────────────────
  // Returns the fresh billing summary so clients can update their cache
  // directly instead of firing a follow-up fetch.
  @Post('verify')
  @SetMetadata('permissions', ['subscription.manage'])
  async verifySubscription(
    @CurrentUser() user: User,
    @Body() body: VerifyTopupDto, // reuse same DTO — just needs reference
  ) {
    await this.subscriptionPayment.verifyAndConfirm(
      user.companyId,
      body.reference,
    );
    return this.billingSummary.get(user.companyId);
  }

  @Post('renew')
  @SetMetadata('permissions', ['subscription.manage'])
  renewSubscription(
    @CurrentUser() user: User,
    @Body() body: RenewSubscriptionDto,
  ) {
    return this.subscriptionPayment.initiateRenewal(
      user.companyId,
      user.email,
      body?.callbackUrl,
    );
  }

  // ── Invoices ──────────────────────────────────────────────
  @Get('invoices')
  @SetMetadata('permissions', ['subscription.read'])
  getInvoices(@CurrentUser() user: User) {
    return this.invoices.getByCompany(user.companyId);
  }

  /**
   * The invoice for one payment, as a PDF.
   *
   * Rendered on demand rather than stored: it is a few rows and a page of
   * HTML, so generating one costs less than tracking a file — and every
   * historical payment gets an invoice without a backfill.
   */
  @Get('invoices/:invoiceId/pdf')
  @SetMetadata('permissions', ['subscription.read'])
  async getInvoicePdf(
    @CurrentUser() user: User,
    @Param('invoiceId') invoiceId: string,
    // FastifyReply, not Express Response — this app runs on the Fastify
    // adapter, so header/send helpers differ.
    @Res() reply: FastifyReply,
  ) {
    const pdf = await this.invoicePdf.render(user.companyId, invoiceId);
    return reply
      .header('Content-Type', 'application/pdf')
      .header(
        'Content-Disposition',
        `attachment; filename="invoice-SC-${invoiceId.slice(0, 8).toUpperCase()}.pdf"`,
      )
      .header('Content-Length', pdf.length)
      .send(pdf);
  }

  // ── Credit bundles ────────────────────────────────────────
  @Get('credits/bundles')
  @SetMetadata('permissions', ['credits.read'])
  getBundles() {
    return this.topup.getBundles();
  }

  // ── Initiate credit topup ─────────────────────────────────
  @Post('credits/initiate')
  @SetMetadata('permissions', ['credits.manage'])
  initiateTopup(
    @CurrentUser() user: User,
    @Body() body: InitiateTopupDto,
    @Ip() ip: string,
  ) {
    return this.topup.initiate(
      user.companyId,
      user.email,
      body.credits,
      body.callbackUrl,
      { id: user.id, ip },
    );
  }

  // ── Manual verify fallback ────────────────────────────────
  // Returns the fresh billing summary so clients can update their cache
  // directly instead of firing a follow-up fetch.
  @Post('credits/verify')
  @SetMetadata('permissions', ['credits.manage'])
  async verifyTopup(@CurrentUser() user: User, @Body() body: VerifyTopupDto) {
    await this.topup.verifyAndConfirm(user.companyId, body.reference);
    return this.billingSummary.get(user.companyId);
  }

  // ── Topup history ─────────────────────────────────────────
  @Get('credits/history')
  @SetMetadata('permissions', ['credits.read'])
  getTopupHistory(@CurrentUser() user: User) {
    return this.topup.getHistory(user.companyId);
  }

  /**
   * Plan, status, top-ups and invoices for the billing page. Anyone without
   * subscription.read (every staff role) gets the subscription alone: plan
   * and status, which /subscriptions/me already gives every member. The
   * live POS app checks the plan here at sign-in, so a 403 locked every
   * staff member out of it (2026-11-18).
   */
  @Get('billing-summary')
  async getBillingSummary(@CurrentUser() user: User) {
    if (user.permissions?.includes('subscription.read')) {
      return this.billingSummary.get(user.companyId);
    }
    const sub = await this.subscriptions.getWithPlan(user.companyId);
    const { paystackAuthorizationCode: _card, ...subscription } = (sub ??
      {}) as Record<string, unknown>;
    return {
      subscription: sub ? subscription : null,
      plans: [],
      topups: [],
      invoices: [],
    };
  }
}

// ── Billing webhook — no JWT guard ───────────────────────────
@Controller('webhooks/paystack/billing')
export class BillingWebhookController extends BaseController {
  private readonly logger = new Logger(BillingWebhookController.name);

  constructor(private readonly webhookService: SubscriptionWebhookService) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-paystack-signature') signature: string,
  ) {
    const rawBody = req.rawBody as Buffer;

    // Signature first, and deliberately allowed to throw: an unsigned or
    // forged payload is not ours to acknowledge.
    const { raw } = this.webhookService.processWebhook(rawBody, signature);

    // `raw` is the parsed payload; `event` on the same result is just the
    // event *name*. Passing the name here meant handleEvent read `.event`
    // off a string, got undefined, and every delivery fell through to
    // "Unhandled event" — so no subscription was ever activated by webhook.
    try {
      await this.webhookService.handleEvent(raw);
    } catch (err) {
      // Acknowledge anyway. Paystack retries anything that isn't a 200 —
      // hourly for 10 hours in test, and for 72 hours in live — so letting a
      // handler failure surface as 4xx/5xx turns one bad event into a day of
      // repeats that will fail identically. The delivery genuinely arrived;
      // what we did with it is our problem, and the log is where it belongs.
      this.logger.error(
        `[BillingWebhook] handler failed for event ${(raw as { event?: string })?.event ?? 'unknown'}`,
        err instanceof Error ? err.stack : String(err),
      );
    }

    return { received: true };
  }
}
