// src/domains/subscriptions/services/billing-paystack.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { InitializeBillingInput } from '../inputs/initialize-billing.type';
import { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';

const BASE_URL = 'https://api.paystack.co';

export type PaystackInterval =
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'biannually'
  | 'annually';

/** Paystack's interval for each billing cycle. `quarterly` isn't in
 *  Paystack's published API spec, but it's accepted (tested 2026-10-26). */
export const PAYSTACK_INTERVAL: Record<BillingCycle, PaystackInterval> = {
  monthly: 'monthly',
  quarterly: 'quarterly',
  semiannual: 'biannually',
  annual: 'annually',
};

/** Statuses of a subscription Paystack will no longer charge. A
 *  `non-renewing` one ends on its next payment date without charging. */
export const PAYSTACK_SUBSCRIPTION_OFF = new Set([
  'non-renewing',
  'cancelled',
  'complete',
]);

export type PaystackSubscription = {
  subscriptionCode: string;
  emailToken: string | null;
  /** active, attention (a charge failed), non-renewing, cancelled, complete */
  status: string;
  nextPaymentDate: Date | null;
  amountKobo: number | null;
  planCode: string | null;
  customerCode: string | null;
  openInvoice: string | null;
  card: {
    brand: string | null;
    last4: string | null;
    expMonth: string | null;
    expYear: string | null;
  } | null;
};

/** A Paystack refusal, keeping Paystack's own error code
 *  (e.g. `duplicate_subscription`) so callers can tell refusals apart. */
export class PaystackBillingError extends BadRequestException {
  constructor(
    message: string,
    readonly paystackCode: string | null = null,
  ) {
    super(message);
  }
}

function toSubscription(data: any): PaystackSubscription {
  const auth = data?.authorization;
  return {
    subscriptionCode: data?.subscription_code,
    emailToken: data?.email_token ?? null,
    status: data?.status ?? 'unknown',
    nextPaymentDate: data?.next_payment_date
      ? new Date(data.next_payment_date)
      : null,
    amountKobo: typeof data?.amount === 'number' ? data.amount : null,
    planCode:
      typeof data?.plan === 'object'
        ? (data.plan?.plan_code ?? null)
        : (data?.plan ?? null),
    customerCode:
      typeof data?.customer === 'object'
        ? (data.customer?.customer_code ?? null)
        : null,
    openInvoice: data?.open_invoice ?? null,
    card: auth
      ? {
          brand: auth.brand ?? auth.card_type ?? null,
          last4: auth.last4 ?? null,
          expMonth: auth.exp_month ?? null,
          expYear: auth.exp_year ?? null,
        }
      : null,
  };
}

@Injectable()
export class BillingPaystackService {
  private readonly logger = new Logger(BillingPaystackService.name);

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  // ── Read key at call time via ConfigService ───────────────
  private get secretKey(): string {
    const key = this.config.get<string>('PAYSTACK_BILLING_SECRET_KEY');
    if (!key) {
      throw new BadRequestException(
        'PAYSTACK_BILLING_SECRET_KEY is not configured',
      );
    }
    return key;
  }

  private get frontendUrl(): string {
    return (
      this.config.get<string>('CLIENT_DASHBOARD_URL') ?? 'http://localhost:3000'
    );
  }

  private toKobo(amountNGN: number): number {
    if (!Number.isFinite(amountNGN) || amountNGN <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }
    return Math.round(amountNGN * 100);
  }

  // ── Initialize transaction ────────────────────────────────
  async initializeTransaction(input: InitializeBillingInput) {
    const payload = {
      email: input.email,
      amount: this.toKobo(input.amountNGN),
      currency: 'NGN',
      reference: input.reference,
      callback_url:
        input.callbackUrl ?? `${this.frontendUrl}/billing?topup=success`,
      metadata: input.metadata ?? undefined,
    };

    try {
      const response = await firstValueFrom(
        this.http.post(`${BASE_URL}/transaction/initialize`, payload, {
          headers: {
            Authorization: `Bearer ${this.secretKey}`,
            'Content-Type': 'application/json',
          },
        }),
      );

      const body = response.data;

      if (!body?.status) {
        throw new BadRequestException(
          body?.message ?? 'Failed to initialize Paystack transaction',
        );
      }

      return {
        status: body.status,
        message: body.message,
        data: {
          authorizationUrl: body.data?.authorization_url ?? null,
          accessCode: body.data?.access_code ?? null,
          reference: body.data?.reference ?? input.reference,
        },
      };
    } catch (error: any) {
      this.logger.error('Paystack billing initialize failed', {
        status: error?.response?.status,
        data: error?.response?.data,
        message: error?.message,
      });

      throw new BadRequestException(
        error?.response?.data?.message ??
          'Failed to initialize billing payment',
      );
    }
  }

  // ── Verify transaction ────────────────────────────────────
  async verifyTransaction(reference: string) {
    if (!reference) {
      throw new BadRequestException('Reference is required');
    }

    try {
      const response = await firstValueFrom(
        this.http.get(`${BASE_URL}/transaction/verify/${reference}`, {
          headers: {
            Authorization: `Bearer ${this.secretKey}`,
          },
        }),
      );

      const body = response.data;

      if (!body?.status) {
        throw new BadRequestException(
          body?.message ?? 'Failed to verify Paystack transaction',
        );
      }

      const data = body.data;

      return {
        verified: data?.status === 'success',
        reference: data?.reference ?? reference,
        status: data?.status ?? null,
        amountNGN: typeof data?.amount === 'number' ? data.amount / 100 : null,
        currency: data?.currency ?? null,
        paidAt: data?.paid_at ?? null,
        channel: data?.channel ?? null,
        gatewayResponse: data?.gateway_response ?? null,
        customer: data?.customer ?? null,
        metadata: data?.metadata ?? null,
        raw: data,
      };
    } catch (error: any) {
      this.logger.error('Paystack billing verify failed', {
        status: error?.response?.status,
        data: error?.response?.data,
        message: error?.message,
      });

      throw new BadRequestException(
        error?.response?.data?.message ?? 'Failed to verify billing payment',
      );
    }
  }

  // ── Validate webhook signature ────────────────────────────
  validateWebhookSignature(
    rawBody: Buffer | string,
    signature: string,
  ): boolean {
    if (!signature) return false;

    const hash = crypto
      .createHmac('sha512', this.secretKey)
      .update(rawBody)
      .digest('hex');

    return hash === signature;
  }

  // ── Process webhook ───────────────────────────────────────
  processWebhook(rawBody: Buffer | string, signature: string) {
    const isValid = this.validateWebhookSignature(rawBody, signature);

    if (!isValid) {
      throw new BadRequestException(
        'Invalid Paystack billing webhook signature',
      );
    }

    const event =
      typeof rawBody === 'string'
        ? JSON.parse(rawBody)
        : JSON.parse(rawBody.toString('utf8'));

    return {
      valid: true,
      event: event?.event ?? null,
      reference: event?.data?.reference ?? null,
      status: event?.data?.status ?? null,
      amountNGN:
        typeof event?.data?.amount === 'number'
          ? event.data.amount / 100
          : null,
      currency: event?.data?.currency ?? null,
      metadata: event?.data?.metadata ?? null,
      raw: event,
    };
  }

  // ── Paystack API call ─────────────────────────────────────
  // Returns the response's `data`. A refusal becomes a PaystackBillingError
  // carrying Paystack's message and error code.
  private async call(
    method: 'get' | 'post' | 'put',
    path: string,
    failure: string,
    body?: unknown,
  ): Promise<any> {
    const headers = {
      Authorization: `Bearer ${this.secretKey}`,
      'Content-Type': 'application/json',
    };
    try {
      const response = await firstValueFrom(
        method === 'get'
          ? this.http.get(`${BASE_URL}${path}`, { headers })
          : this.http[method](`${BASE_URL}${path}`, body ?? {}, { headers }),
      );
      if (!response.data?.status) {
        throw new PaystackBillingError(
          response.data?.message ?? failure,
          response.data?.code ?? null,
        );
      }
      return response.data.data;
    } catch (error: any) {
      if (error instanceof PaystackBillingError) throw error;
      this.logger.error(`Paystack ${failure}`, {
        status: error?.response?.status,
        data: error?.response?.data,
        message: error?.message,
      });
      throw new PaystackBillingError(
        error?.response?.data?.message ?? failure,
        error?.response?.data?.code ?? null,
      );
    }
  }

  // ── Plans ─────────────────────────────────────────────────
  // Invoice emails and SMS are off: merchants hear about renewals from us.
  async createPlan(input: {
    name: string;
    amountNGN: number;
    interval: PaystackInterval;
    description?: string;
  }) {
    const data = await this.call('post', '/plan', 'create plan failed', {
      name: input.name,
      amount: this.toKobo(input.amountNGN),
      interval: input.interval,
      currency: 'NGN',
      description: input.description,
      send_invoices: false,
      send_sms: false,
    });
    return {
      planCode: data?.plan_code ?? null,
      name: data?.name ?? null,
      amount: data?.amount ?? null,
      interval: data?.interval ?? null,
    };
  }

  async fetchPlan(planCode: string) {
    const data = await this.call(
      'get',
      `/plan/${planCode}`,
      'fetch plan failed',
    );
    return {
      planCode: data?.plan_code as string,
      amountKobo: typeof data?.amount === 'number' ? data.amount : null,
      currency: (data?.currency as string) ?? null,
      interval: (data?.interval as string) ?? null,
      sendInvoices: data?.send_invoices === true,
      sendSms: data?.send_sms === true,
    };
  }

  async listPlans(): Promise<
    { planCode: string; name: string; amountKobo: number; interval: string }[]
  > {
    const data = await this.call(
      'get',
      '/plan?perPage=100',
      'list plans failed',
    );
    return (Array.isArray(data) ? data : []).map((p: any) => ({
      planCode: p.plan_code,
      name: p.name,
      amountKobo: p.amount,
      interval: p.interval,
    }));
  }

  // ── Subscriptions ─────────────────────────────────────────
  // Creating one charges nothing: the first debit is on startDate, which
  // Paystack keeps exactly. A customer can only have one active
  // subscription per plan (`duplicate_subscription`).
  async createSubscription(input: {
    customerCode: string;
    planCode: string;
    authorizationCode: string;
    startDate: Date;
  }): Promise<PaystackSubscription> {
    const data = await this.call(
      'post',
      '/subscription',
      'create subscription failed',
      {
        customer: input.customerCode,
        plan: input.planCode,
        authorization: input.authorizationCode,
        start_date: input.startDate.toISOString(),
      },
    );
    return toSubscription(data);
  }

  async fetchSubscription(code: string): Promise<PaystackSubscription> {
    const data = await this.call(
      'get',
      `/subscription/${code}`,
      'fetch subscription failed',
    );
    return toSubscription({ ...data, subscription_code: code });
  }

  /**
   * Stops Paystack charging a subscription, and confirms it took.
   *
   * Paystack can reply "Subscription disabled successfully" without applying
   * it (seen in test mode when the disable followed the create within a
   * second: the subscription stayed active and was charged), so the reply
   * isn't trusted. The subscription is read back until it's non-renewing,
   * cancelled or complete, disabled once more if not, and a PaystackBillingError
   * with code `disable_not_applied` is thrown if it's still being charged.
   */
  async disableSubscription(code: string, emailToken: string): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt++) {
      await this.call(
        'post',
        '/subscription/disable',
        'disable subscription failed',
        {
          code,
          token: emailToken,
        },
      );
      for (let check = 0; check < 3; check++) {
        await this.wait(2000);
        const { status } = await this.fetchSubscription(code);
        if (PAYSTACK_SUBSCRIPTION_OFF.has(status)) return;
      }
    }
    throw new PaystackBillingError(
      `Paystack subscription ${code} is still being charged after two disables`,
      'disable_not_applied',
    );
  }

  /** A page where the customer can replace their card or cancel. The link
   *  expires after 24 hours, so fetch it when it's about to be used. */
  async generateManageLink(code: string): Promise<string> {
    const data = await this.call(
      'get',
      `/subscription/${code}/manage/link`,
      'manage link failed',
    );
    return data?.link;
  }

  // ── Transactions ──────────────────────────────────────────
  // `customer_code` (not `customer`, which takes Paystack's numeric id).
  // Renewal charges come back with an empty `plan` here; they're marked by
  // metadata.invoice_action, and verifyTransaction returns their plan.
  async listTransactions(input: {
    customerCode: string;
    status: 'success' | 'failed' | 'abandoned';
    from: Date;
  }): Promise<any[]> {
    const query = new URLSearchParams({
      customer_code: input.customerCode,
      status: input.status,
      from: input.from.toISOString(),
      perPage: '100',
    });
    const data = await this.call(
      'get',
      `/transaction?${query.toString()}`,
      'list transactions failed',
    );
    return Array.isArray(data) ? data : [];
  }

  // A method rather than a bare setTimeout, so tests can skip the wait.
  protected wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
