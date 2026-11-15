import { DemoPolicyService } from 'src/domains/demo/demo-policy.service';
import { isDemoRequest } from 'src/domains/demo/demo-context';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { and, eq } from 'drizzle-orm';
import * as crypto from 'crypto';

import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  paymentMethods,
} from 'src/infrastructure/drizzle/schema';
import {
  PaystackSubaccountsService,
  type PaystackSubaccountConfig,
} from './paystack-subaccounts.service';
import {
  getPlatformSecretKey,
  getPlatformPublicKey,
} from './paystack-platform.config';

type PaystackConfig = {
  publicKey?: string | null;
  secretKey?: string | null;
  channels?: string[] | null;
  callbackUrl?: string | null;
};

type InitializePaystackInput = {
  companyId: string;
  storeId: string;
  email: string;
  amount: number; // major unit, e.g. 5000 NGN
  currency?: string; // default NGN
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, any>;
  channels?: string[];
};

/**
 * Pulls the split breakdown out of a Paystack transaction.
 *
 * Read defensively on purpose. Paystack returns `fees` on every transaction
 * but the split fields only appear once a subaccount is involved, and the
 * exact shape (`split`, `fees_split`, `subaccount`) varies with how the
 * transaction was created — a non-split charge comes back with `fees_split`
 * null, as seen in production. So each field is probed rather than assumed,
 * and anything missing stays null rather than becoming a wrong number: a
 * null here reads as "we don't know", which is honest, where a 0 would read
 * as "we earned nothing", which would be a lie.
 *
 * `merchantSettled` is derived rather than read, since Paystack expresses
 * the merchant's share in different places depending on the split type.
 */
export function extractSplit(data: any) {
  const amount = num(data?.amount);
  const gatewayFee = num(data?.fees);

  // Our cut. `fees_split.integration` is the platform's share when Paystack
  // itemises it; `split.subaccount` (when present) is the merchant's, so the
  // remainder is ours.
  const platformFee =
    num(data?.fees_split?.integration) ??
    (amount !== null &&
    num(data?.split?.subaccount) !== null &&
    gatewayFee !== null
      ? amount - (num(data?.split?.subaccount) as number) - gatewayFee
      : null);

  const merchantSettled =
    num(data?.split?.subaccount) ??
    num(data?.fees_split?.subaccount) ??
    (amount !== null && platformFee !== null && gatewayFee !== null
      ? amount - platformFee - gatewayFee
      : null);

  return {
    platformFeeMinor: platformFee,
    gatewayFeeMinor: gatewayFee,
    merchantSettledMinor: merchantSettled,
    settlementModel:
      (data?.metadata?.settlementModel as string | undefined) ??
      (data?.subaccount?.subaccount_code ? 'subaccount' : null),
  };
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}

export class PaystackTransactionNotFoundException extends BadRequestException {}

@Injectable()
export class PaystackService {
  private readonly baseUrl = 'https://api.paystack.co';
  private readonly logger = new Logger(PaystackService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly http: HttpService,
    private readonly subaccounts: PaystackSubaccountsService,
    private readonly demo: DemoPolicyService,
  ) {}

  private async getStorePaystackMethod(
    companyId: string,
    storeId: string,
    { requireEnabled = true } = {},
  ) {
    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, storeId),
          eq(paymentMethods.method, 'gateway'),
          eq(paymentMethods.provider, 'paystack'),
        ),
      )
      .limit(1)
      .execute();

    const row = rows?.[0];
    if (!row) {
      throw new NotFoundException('Paystack is not configured for this store');
    }

    if (requireEnabled && !row.isEnabled) {
      throw new BadRequestException('Paystack is disabled for this store');
    }
    return row;
  }

  /**
   * Resolves which Paystack credentials this store transacts with.
   *
   * Two models, and this is the only place that decides between them:
   *
   * - **Enterprise** keeps its own API keys. They negotiate their own terms
   *   and usually have an existing Paystack relationship, so there's nothing
   *   to gain by taking a cut or moving their settlement.
   * - **Everyone else**, trials included, transacts on the *platform's* key
   *   with their subaccount receiving settlement. That's what lets us own the
   *   single webhook URL Paystack allows per account, instead of asking every
   *   merchant to configure one in their own dashboard — which some can't,
   *   since it would displace their existing integration.
   */
  private async getSecretKey(companyId: string, storeId: string) {
    // The public demo never reaches Paystack (docs/demo/plan.md).
    if (isDemoRequest() || (await this.demo.isPublicDemo(companyId))) {
      throw new BadRequestException(
        'Card payments are switched off in the demo store. Choose bank transfer to see an order come through.',
      );
    }
    const method = await this.getStorePaystackMethod(companyId, storeId);
    const config = (method.config ?? {}) as PaystackConfig &
      PaystackSubaccountConfig;

    const useSubaccount = await this.subaccounts.usesSubaccount(companyId);

    if (useSubaccount) {
      // Read from bank_accounts, the single record of a merchant's bank
      // details — not from a second copy in payment_methods.config.
      const subaccountCode =
        await this.subaccounts.getSubaccountCode(companyId);

      if (!subaccountCode) {
        throw new BadRequestException(
          'This store has not chosen a payout account yet, so card payments are unavailable.',
        );
      }

      return {
        method,
        config,
        secretKey: getPlatformSecretKey(),
        subaccountCode,
      };
    }

    if (!config.secretKey) {
      throw new BadRequestException(
        'Paystack secret key is missing for this store',
      );
    }

    return {
      method,
      config,
      secretKey: config.secretKey,
      subaccountCode: null as string | null,
    };
  }

  /**
   * The key to ask Paystack about a payment that was already made. Unlike
   * starting one, it doesn't need a current payout account or Paystack
   * still switched on: a store that stopped payouts or turned card off
   * still has to see through the payments shoppers already made.
   */
  private async getVerifyKey(companyId: string, storeId: string) {
    if (await this.subaccounts.usesSubaccount(companyId)) {
      return getPlatformSecretKey();
    }

    const method = await this.getStorePaystackMethod(companyId, storeId, {
      requireEnabled: false,
    });
    const secretKey = (method.config as PaystackConfig | null)?.secretKey;
    if (!secretKey) {
      throw new BadRequestException(
        'Paystack secret key is missing for this store',
      );
    }
    return secretKey;
  }

  private toSubunit(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }

    // Paystack expects amount in the lowest currency unit
    return Math.round(amount * 100);
  }

  async getPublicCheckoutConfig(companyId: string, storeId: string) {
    const method = await this.getStorePaystackMethod(companyId, storeId);
    const config = (method.config ?? {}) as PaystackConfig &
      PaystackSubaccountConfig;

    // Subaccount merchants transact on our integration, so the storefront
    // initialises Paystack with the *platform's* public key, not theirs.
    const useSubaccount = await this.subaccounts.usesSubaccount(companyId);

    return {
      provider: 'paystack',
      publicKey: useSubaccount
        ? getPlatformPublicKey()
        : (config.publicKey ?? null),
      channels: config.channels ?? null,
      callbackUrl: config.callbackUrl ?? null,
    };
  }

  async initializeTransaction(input: InitializePaystackInput) {
    const { config, secretKey, subaccountCode } = await this.getSecretKey(
      input.companyId,
      input.storeId,
    );
    const payload = {
      email: input.email,
      amount: this.toSubunit(input.amount),
      currency: input.currency ?? 'NGN',
      reference: input.reference,
      callback_url: input.callbackUrl ?? config.callbackUrl ?? undefined,
      // Records which model created this transaction. A merchant who changes
      // plan mid-flight would otherwise have it verified against the wrong
      // credentials — the transaction must be resolved the way it was made,
      // not the way the store is configured now.
      metadata: {
        ...(input.metadata ?? {}),
        settlementModel: subaccountCode ? 'subaccount' : 'merchant_key',
      },
      channels: input.channels ?? config.channels ?? undefined,
      // Present only on the platform integration — Paystack settles the
      // merchant's share straight to their own bank account and credits our
      // percentage_charge to us, simultaneously, with no payout step of ours.
      //
      // bearer_type is NOT optional here. It defaults to the main account
      // absorbing Paystack's own transaction fee (~1.5%), which would come
      // out of our 1% and run at a loss on every sale. Naming the subaccount
      // as bearer puts Paystack's fee on the merchant, as intended.
      ...(subaccountCode
        ? { subaccount: subaccountCode, bearer: 'subaccount' }
        : {}),
    };

    try {
      const response = await firstValueFrom(
        this.http.post(`${this.baseUrl}/transaction/initialize`, payload, {
          headers: {
            Authorization: `Bearer ${secretKey}`,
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
      console.error('Paystack initialize failed:', {
        status: error?.response?.status,
        data: error?.response?.data,
        message: error?.message,
      });

      throw new BadRequestException(
        error?.response?.data?.message ??
          'Failed to initialize Paystack transaction',
      );
    }
  }

  async verifyTransaction(
    companyId: string,
    storeId: string,
    reference: string,
  ) {
    if (!reference) {
      throw new BadRequestException('reference is required');
    }

    const secretKey = await this.getVerifyKey(companyId, storeId);

    let response: { data: any };
    try {
      response = await firstValueFrom(
        this.http.get(`${this.baseUrl}/transaction/verify/${reference}`, {
          headers: {
            Authorization: `Bearer ${secretKey}`,
          },
        }),
      );
    } catch (err: any) {
      const status = err?.response?.status;
      const message = err?.response?.data?.message ?? err?.message;
      this.logger.warn(`[Paystack] verify ${reference}: ${status} ${message}`);
      // Paystack's answer for a reference it has no transaction under; a "not paid", not a server error.
      if (status === 400 || status === 404) {
        throw new PaystackTransactionNotFoundException(message);
      }
      throw err;
    }

    const body = response.data;

    if (!body?.status) {
      throw new BadRequestException(
        body?.message ?? 'Failed to verify Paystack transaction',
      );
    }

    const data = body.data;

    return {
      provider: 'paystack',
      verified: data?.status === 'success',
      reference: data?.reference ?? reference,
      status: data?.status ?? null,
      amount: typeof data?.amount === 'number' ? data.amount / 100 : null,
      currency: data?.currency ?? null,
      paidAt: data?.paid_at ?? null,
      channel: data?.channel ?? null,
      gatewayResponse: data?.gateway_response ?? null,
      customer: data?.customer ?? null,
      authorization: data?.authorization ?? null,
      split: extractSplit(data),
      raw: data,
    };
  }

  // Every split merchant charges on our Paystack account, so verifying a reference proves it was paid, not who it was paid to.
  async assertPaidToCompany(companyId: string, charge: any): Promise<void> {
    // Own-keys merchants were verified against their own account.
    if (!(await this.subaccounts.usesSubaccount(companyId))) return;

    // Our initialize always names the store's subaccount; a charge without one was made some other way.
    const code: string | null = charge?.subaccount?.subaccount_code ?? null;
    const [ours] = code
      ? await this.db
          .select({ id: bankAccounts.id })
          .from(bankAccounts)
          .where(
            and(
              eq(bankAccounts.companyId, companyId),
              eq(bankAccounts.paystackSubaccountCode, code),
            ),
          )
          .limit(1)
          .execute()
      : [];

    if (!ours) {
      this.logger.error(
        `[Paystack][ALERT] ${charge?.reference} was paid to ${code ?? 'no subaccount'}, not company ${companyId}; refusing it`,
      );
      throw new BadRequestException('This payment was not made to this store.');
    }
  }

  async validateWebhookForStore(
    rawBody: Buffer | string,
    signature: string,
    companyId: string,
    storeId: string,
  ): Promise<boolean> {
    try {
      const secretKey = await this.getVerifyKey(companyId, storeId);
      return this.validateWebhookSignature(rawBody, signature, secretKey);
    } catch {
      return false;
    }
  }

  validateWebhookSignature(
    rawBody: Buffer | string,
    signature: string,
    secretKey: string,
  ) {
    if (!signature) return false;

    const hash = crypto
      .createHmac('sha512', secretKey)
      .update(rawBody)
      .digest('hex');

    return hash === signature;
  }

  async processWebhook(
    companyId: string,
    storeId: string,
    rawBody: Buffer | string,
    signature: string,
  ) {
    const { secretKey } = await this.getSecretKey(companyId, storeId);

    const isValid = this.validateWebhookSignature(
      rawBody,
      signature,
      secretKey,
    );

    if (!isValid) {
      throw new BadRequestException('Invalid Paystack webhook signature');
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
      amount:
        typeof event?.data?.amount === 'number'
          ? event.data.amount / 100
          : null,
      currency: event?.data?.currency ?? null,
      raw: event,
    };
  }
}
