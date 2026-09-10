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

import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  companySubscriptions,
  paymentMethods,
  stores,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';
import {
  getPlatformSecretKey,
  getPlatformPercentageCharge,
} from './paystack-platform.config';

const BASE_URL = 'https://api.paystack.co';

/**
 * Shape stored in payment_methods.config for a Paystack row that settles via
 * a subaccount on our own integration.
 *
 * The bank details are kept alongside the code deliberately: they are the
 * record of who we settled money to, which matters for reconciliation and
 * for whatever identity obligations land later. `accountName` is the name
 * Paystack resolved, not one the merchant typed.
 */
export type PaystackSubaccountConfig = {
  subaccountCode?: string | null;
  bankCode?: string | null;
  accountNumber?: string | null;
  accountName?: string | null;
  bankName?: string | null;
  percentageCharge?: number | null;
  createdAt?: string | null;
  /**
   * When the settlement details were last changed.
   *
   * Paystack holds a subaccount's FIRST payout indefinitely until it
   * manually verifies it, and changing the bank details re-triggers that
   * hold. Transactions keep succeeding throughout — only the payout waits —
   * so without surfacing this a merchant takes sales for days and sees no
   * money, with nothing explaining why.
   */
  detailsChangedAt?: string | null;
  /** Set once a payout has been observed, so the hold notice can stop. */
  firstPayoutConfirmedAt?: string | null;
};

export type PaystackBank = {
  name: string;
  code: string;
  currency: string;
};

@Injectable()
export class PaystackSubaccountsService {
  private readonly logger = new Logger(PaystackSubaccountsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly http: HttpService,
  ) {}

  private platformHeaders() {
    return {
      Authorization: `Bearer ${getPlatformSecretKey()}`,
      'Content-Type': 'application/json',
    };
  }

  // ── Plan gate ──────────────────────────────────────────────────────────

  /**
   * Enterprise merchants keep their own Paystack keys — they negotiate their
   * own terms and usually have an existing Paystack relationship, so there's
   * nothing to gain by taking a cut or moving their settlement. Everyone
   * else, trials included, transacts under our integration.
   */
  async usesSubaccount(companyId: string): Promise<boolean> {
    // The plan name lives on subscription_plans, not on the subscription
    // row — same join the orders service uses for its Enterprise gate.
    const [sub] = await this.db
      .select({ planName: subscriptionPlans.name })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1)
      .execute();

    return !isEnterprisePlan(sub?.planName);
  }

  // ── Bank lookup ────────────────────────────────────────────────────────

  /** Paystack's bank list, for the settlement-account dropdown. */
  async listBanks(currency = 'NGN'): Promise<PaystackBank[]> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${BASE_URL}/bank`, {
          headers: this.platformHeaders(),
          params: { currency, perPage: 100 },
        }),
      );

      return (res.data?.data ?? []).map((b: any) => ({
        name: b.name,
        code: b.code,
        currency: b.currency,
      }));
    } catch (err: any) {
      // Re-thrown as-is when it's already a clear failure of ours — most
      // often "PAYSTACK_PLATFORM_SECRET_KEY missing". Wrapping that in a
      // generic message hid the actual cause and sent someone hunting
      // through Paystack's API for a problem that was in the env file.
      if (err instanceof BadRequestException) throw err;

      this.logger.error(
        `[PaystackSubaccounts] listBanks failed: ${err?.message}`,
      );
      throw new BadRequestException(
        err?.response?.data?.message ?? 'Could not load the list of banks',
      );
    }
  }

  /**
   * Resolves an account number to the name on the account.
   *
   * Not strictly required — subaccount creation validates the account too —
   * but showing the merchant the resolved name before they submit is the
   * difference between "is this you?" and a rejected form with no
   * explanation.
   */
  async resolveAccount(accountNumber: string, bankCode: string) {
    try {
      const res = await firstValueFrom(
        this.http.get(`${BASE_URL}/bank/resolve`, {
          headers: this.platformHeaders(),
          params: { account_number: accountNumber, bank_code: bankCode },
        }),
      );

      return {
        accountNumber: res.data?.data?.account_number ?? accountNumber,
        accountName: res.data?.data?.account_name ?? null,
      };
    } catch (err: any) {
      // Paystack answers 422 for an account it can't resolve, which is a
      // normal outcome of a typo — not a server fault.
      const message =
        err?.response?.data?.message ??
        'Could not resolve that account. Check the number and bank.';
      throw new BadRequestException(message);
    }
  }

  // ── Persistence ────────────────────────────────────────────────────────

  private async findPaystackRow(companyId: string, storeId: string) {
    const [row] = await this.db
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

    return row ?? null;
  }

  async getConfig(
    companyId: string,
    storeId: string,
  ): Promise<PaystackSubaccountConfig> {
    const row = await this.findPaystackRow(companyId, storeId);
    return ((row?.config ?? {}) as PaystackSubaccountConfig) ?? {};
  }

  /** The subaccount code for a store, or null if it has none yet. */
  /**
   * The subaccount Paystack settles to for this company.
   *
   * Read from bank_accounts — the single record of a merchant's bank details
   * — rather than from payment_methods.config, which used to hold a second
   * copy of the same numbers.
   *
   * Company-scoped, not store-scoped: Paystack settles to one account per
   * integration, and a merchant's payout destination isn't a per-store
   * decision the way a display account is.
   */
  async getSubaccountCode(companyId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ code: bankAccounts.paystackSubaccountCode })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.isPayoutAccount, true),
        ),
      )
      .limit(1)
      .execute();

    return row?.code ?? null;
  }

  /**
   * What the settings UI needs to render, in one call.
   *
   * `payoutHoldLikely` is the one worth showing prominently: Paystack holds
   * a new or newly-changed subaccount's first payout until it verifies the
   * account manually. Charges still succeed in that window, so a merchant
   * who isn't told will think their money has gone missing.
   */
  async getStatus(companyId: string, storeId: string) {
    const config = await this.getConfig(companyId, storeId);
    const usesSubaccount = await this.usesSubaccount(companyId);

    // Which bank account Paystack settles to. Read from bank_accounts so the
    // picker in Paystack settings can mark the current one without a second
    // source of truth.
    const [payoutAccount] = await this.db
      .select({
        id: bankAccounts.id,
        percentageCharge: bankAccounts.percentageCharge,
        subaccountCode: bankAccounts.paystackSubaccountCode,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.isPayoutAccount, true),
        ),
      )
      .limit(1)
      .execute();

    return {
      // Enterprise stays on its own API keys — this whole flow doesn't
      // apply to them, and the UI should show the key form instead.
      model: usesSubaccount ? ('subaccount' as const) : ('keys' as const),
      // Connected means Paystack can actually settle — a flagged account
      // with no subaccount behind it (unverified, or flagged before
      // verification existed) cannot, and reporting it as connected sends a
      // merchant looking for a problem at checkout instead of here.
      connected: !!payoutAccount?.subaccountCode,
      payoutAccountId: payoutAccount?.id ?? null,
      subaccountCode: config.subaccountCode ?? null,
      accountName: config.accountName ?? null,
      accountNumber: config.accountNumber ?? null,
      bankName: config.bankName ?? null,
      percentageCharge: payoutAccount?.percentageCharge
        ? Number(payoutAccount.percentageCharge)
        : getPlatformPercentageCharge(),
      payoutHoldLikely:
        !!config.subaccountCode && !config.firstPayoutConfirmedAt,
      detailsChangedAt: config.detailsChangedAt ?? null,
      /** Card payments are only offered once settlement details exist. */
      readyForCheckout: !usesSubaccount || !!config.subaccountCode,
    };
  }

  private async writeConfig(
    companyId: string,
    storeId: string,
    patch: Partial<PaystackSubaccountConfig>,
    opts?: { status?: string },
  ) {
    const row = await this.findPaystackRow(companyId, storeId);
    const existing = ((row?.config ?? {}) as PaystackSubaccountConfig) ?? {};
    const config = { ...existing, ...patch };

    if (row) {
      await this.db
        .update(paymentMethods)
        .set({
          config,
          ...(opts?.status ? { status: opts.status } : {}),
          updatedAt: new Date(),
        })
        .where(eq(paymentMethods.id, row.id))
        .execute();
      return config;
    }

    await this.db
      .insert(paymentMethods)
      .values({
        companyId,
        storeId,
        method: 'gateway',
        provider: 'paystack',
        isEnabled: false,
        status: opts?.status ?? 'disconnected',
        config,
      })
      .execute();

    return config;
  }

  // ── Create / update ────────────────────────────────────────────────────

  /**
   * Points Paystack settlement at a bank account.
   *
   * bank_accounts is the single record of a merchant's bank details, so the
   * subaccount is created FROM one of those rows rather than from a second
   * form asking for the same numbers again. The resulting subaccount code is
   * written back onto that row.
   *
   * Nigeria-only by necessity: a subaccount needs a Paystack bank code, which
   * only exists for accounts Paystack could verify. A UK merchant settles via
   * Stripe Connect instead.
   */
  async setPayoutAccount(
    companyId: string,
    bankAccountId: string,
    storeId?: string,
  ) {
    const [account] = await this.db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.id, bankAccountId),
        ),
      )
      .limit(1)
      .execute();

    if (!account) throw new NotFoundException('Bank account not found');

    if (!account.bankCode || !account.verifiedAt) {
      throw new BadRequestException(
        'Only a verified account can receive payouts. Paystack needs to confirm the account before it can settle to it.',
      );
    }

    const percentageCharge = getPlatformPercentageCharge();
    const client = this.platformHeaders();

    // Reuse the subaccount if this account already has one — Paystack has no
    // delete, and a second subaccount against the same bank details would
    // leave an orphan collecting nothing.
    const isUpdate = !!account.paystackSubaccountCode;
    const url = isUpdate
      ? `${BASE_URL}/subaccount/${account.paystackSubaccountCode}`
      : `${BASE_URL}/subaccount`;

    const payload = {
      business_name: account.accountName,
      bank_code: account.bankCode,
      account_number: account.accountNumber,
      percentage_charge: percentageCharge,
    };

    let subaccountCode = account.paystackSubaccountCode;
    try {
      const res = await firstValueFrom(
        isUpdate
          ? this.http.put(url, payload, { headers: client })
          : this.http.post(url, payload, { headers: client }),
      );
      subaccountCode = res.data?.data?.subaccount_code ?? subaccountCode;
    } catch (err: any) {
      throw new BadRequestException(
        err?.response?.data?.message ??
          'Paystack could not accept those settlement details',
      );
    }

    // One payout account per company: clearing the others first means a
    // merchant switching accounts can't end up with two rows both claiming
    // to be where money lands.
    await this.db
      .update(bankAccounts)
      .set({ isPayoutAccount: false, updatedAt: new Date() })
      .where(eq(bankAccounts.companyId, companyId))
      .execute();

    await this.db
      .update(bankAccounts)
      .set({
        isPayoutAccount: true,
        paystackSubaccountCode: subaccountCode,
        percentageCharge: String(percentageCharge),
        // Both creation and a details change restart Paystack's hold on the
        // first payout, so this is stamped on either path.
        payoutDetailsChangedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(bankAccounts.id, bankAccountId))
      .execute();

    // The card's status badge reads payment_methods.status, so it has to be
    // maintained here — otherwise it keeps whatever an earlier flow left
    // behind and shows "Connected" for a store that can't take a card.
    if (storeId) {
      await this.writeConfig(companyId, storeId, {}, { status: 'connected' });
    }

    return { subaccountCode, percentageCharge };
  }

  /** Stops Paystack settling to this company. Card payments stop with it,
   * since there would be nowhere to send the merchant's share. */
  async clearPayoutAccount(companyId: string, storeId?: string) {
    await this.db
      .update(bankAccounts)
      .set({ isPayoutAccount: false, updatedAt: new Date() })
      .where(eq(bankAccounts.companyId, companyId))
      .execute();

    if (storeId) {
      await this.writeConfig(
        companyId,
        storeId,
        {},
        { status: 'disconnected' },
      );
    }

    return { cleared: true };
  }

  /**
   * Creates the subaccount that receives this store's settlement, or updates
   * its bank details if one already exists.
   *
   * Paystack validates the bank account itself here — an invalid account is
   * rejected outright — so a stored subaccount always has a real account
   * behind it.
   */
  async createOrUpdate(
    companyId: string,
    storeId: string,
    input: { bankCode: string; accountNumber: string; businessName?: string },
  ) {
    const existing = await this.getConfig(companyId, storeId);
    const percentageCharge = getPlatformPercentageCharge();

    // Resolve first so the stored record carries the real account name,
    // not one the merchant typed.
    const resolved = await this.resolveAccount(
      input.accountNumber,
      input.bankCode,
    );

    let businessName = input.businessName;
    if (!businessName) {
      const [store] = await this.db
        .select({ name: stores.name })
        .from(stores)
        .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
        .limit(1)
        .execute();
      businessName = store?.name ?? 'Store';
    }

    const isUpdate = !!existing.subaccountCode;
    const url = isUpdate
      ? `${BASE_URL}/subaccount/${existing.subaccountCode}`
      : `${BASE_URL}/subaccount`;

    const payload: Record<string, unknown> = {
      business_name: businessName,
      bank_code: input.bankCode,
      account_number: input.accountNumber,
      percentage_charge: percentageCharge,
    };

    try {
      const res = await firstValueFrom(
        isUpdate
          ? this.http.put(url, payload, { headers: this.platformHeaders() })
          : this.http.post(url, payload, { headers: this.platformHeaders() }),
      );

      const data = res.data?.data ?? {};

      const config = await this.writeConfig(
        companyId,
        storeId,
        {
          subaccountCode: data.subaccount_code ?? existing.subaccountCode,
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
          accountName: resolved.accountName ?? data.account_name ?? null,
          bankName: data.settlement_bank ?? null,
          percentageCharge,
          createdAt: existing.createdAt ?? new Date().toISOString(),
          // Both creation and a bank-details change restart Paystack's
          // payout hold, so this is stamped on either path.
          detailsChangedAt: new Date().toISOString(),
        },
        { status: 'connected' },
      );

      this.logger.log(
        `[PaystackSubaccounts] ${isUpdate ? 'Updated' : 'Created'} subaccount for store ${storeId}`,
      );

      return config;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ??
        'Could not save those settlement details with Paystack';
      throw new BadRequestException(message);
    }
  }

  /**
   * Detaches the subaccount locally and disables the gateway.
   *
   * The Paystack subaccount itself is deactivated rather than deleted —
   * Paystack has no delete, and past transactions reference it.
   */
  async disconnect(companyId: string, storeId: string) {
    const existing = await this.getConfig(companyId, storeId);

    if (existing.subaccountCode) {
      try {
        await firstValueFrom(
          this.http.put(
            `${BASE_URL}/subaccount/${existing.subaccountCode}`,
            { active: false },
            { headers: this.platformHeaders() },
          ),
        );
      } catch (err: any) {
        // Deactivation failing shouldn't block the merchant from detaching
        // locally — the local state is what gates checkout.
        this.logger.warn(
          `[PaystackSubaccounts] could not deactivate ${existing.subaccountCode}: ${err?.message}`,
        );
      }
    }

    await this.writeConfig(
      companyId,
      storeId,
      {
        subaccountCode: null,
        bankCode: null,
        accountNumber: null,
        accountName: null,
        bankName: null,
      },
      { status: 'disconnected' },
    );

    await this.db
      .update(paymentMethods)
      .set({ isEnabled: false, updatedAt: new Date() })
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, storeId),
          eq(paymentMethods.method, 'gateway'),
          eq(paymentMethods.provider, 'paystack'),
        ),
      )
      .execute();

    return { disconnected: true };
  }
}
