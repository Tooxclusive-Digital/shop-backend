import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import Stripe = require('stripe');
import { and, eq } from 'drizzle-orm';

import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { paymentMethods, stores } from 'src/infrastructure/drizzle/schema';
import {
  getPlatformSecretKey,
  getPlatformPublishableKey,
} from './stripe-connect.config';

/**
 * Shape stored in payment_methods.config for a Stripe row under Connect.
 *
 * Replaces the old { publishableKey, secretKey, webhookSecret } key blob —
 * the merchant no longer holds credentials at all, so the only thing worth
 * persisting is which connected account they are, plus enough of Stripe's
 * capability state to know whether checkout can actually offer Stripe yet.
 *
 * `chargesEnabled` is the one that gates checkout: a merchant can finish
 * onboarding and still be restricted pending document review, and offering
 * Stripe in that window produces failed payments at the till.
 */
export type StripeConnectConfig = {
  accountId?: string | null;
  chargesEnabled?: boolean;
  payoutsEnabled?: boolean;
  detailsSubmitted?: boolean;
  /** Stripe's outstanding requirement keys, surfaced so the UI can tell a
   * merchant *what* is blocking them rather than just "not ready". */
  requirementsDue?: string[];
  country?: string | null;
  defaultCurrency?: string | null;
  connectedAt?: string | null;
  lastSyncedAt?: string | null;
};

export type StripeConnectStatus = {
  connected: boolean;
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDue: string[];
  country: string | null;
  defaultCurrency: string | null;
  /** True once Stripe will actually accept charges for this merchant. */
  readyForCheckout: boolean;
};

@Injectable()
export class StripeConnectService {
  constructor(@Inject(DRIZZLE) private readonly db: DbType) {}

  private platformClient() {
    return new Stripe(getPlatformSecretKey());
  }

  // ── Persistence ────────────────────────────────────────────────────────

  private async findStripeRow(companyId: string, storeId: string) {
    const [row] = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, storeId),
          eq(paymentMethods.method, 'gateway'),
          eq(paymentMethods.provider, 'stripe'),
        ),
      )
      .limit(1)
      .execute();

    return row ?? null;
  }

  async getConfig(
    companyId: string,
    storeId: string,
  ): Promise<StripeConnectConfig> {
    const row = await this.findStripeRow(companyId, storeId);
    return ((row?.config ?? {}) as StripeConnectConfig) ?? {};
  }

  /** Resolves the connected account id, or throws — the single place every
   * charge path goes through to find out who it's charging on behalf of. */
  async requireAccountId(companyId: string, storeId: string): Promise<string> {
    const config = await this.getConfig(companyId, storeId);
    if (!config.accountId) {
      throw new BadRequestException(
        'This store has not connected a Stripe account yet',
      );
    }
    if (config.chargesEnabled === false) {
      throw new BadRequestException(
        'This store’s Stripe account cannot accept payments yet. Finish Stripe onboarding to continue.',
      );
    }
    return config.accountId;
  }

  private async writeConfig(
    companyId: string,
    storeId: string,
    patch: Partial<StripeConnectConfig>,
    opts?: { status?: string; isEnabled?: boolean },
  ) {
    const row = await this.findStripeRow(companyId, storeId);
    const existing = ((row?.config ?? {}) as StripeConnectConfig) ?? {};
    const config: StripeConnectConfig = {
      ...existing,
      ...patch,
      lastSyncedAt: new Date().toISOString(),
    };

    if (row) {
      await this.db
        .update(paymentMethods)
        .set({
          config,
          ...(opts?.status ? { status: opts.status } : {}),
          ...(opts?.isEnabled !== undefined
            ? { isEnabled: opts.isEnabled }
            : {}),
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
        provider: 'stripe',
        isEnabled: opts?.isEnabled ?? false,
        status: opts?.status ?? 'disconnected',
        config,
      })
      .execute();

    return config;
  }

  // ── Onboarding ─────────────────────────────────────────────────────────

  /**
   * Creates the connected account if this store doesn't have one yet, then
   * returns a fresh onboarding link.
   *
   * Account links are single-use and short-lived, so this is called again
   * (via the refresh url) whenever a merchant abandons and comes back —
   * the account itself is reused, only the link is new.
   */
  async createOnboardingLink(
    companyId: string,
    storeId: string,
    urls: { returnUrl: string; refreshUrl: string },
  ) {
    const client = this.platformClient();
    const config = await this.getConfig(companyId, storeId);

    let accountId = config.accountId ?? null;

    if (!accountId) {
      const [store] = await this.db
        .select()
        .from(stores)
        .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
        .limit(1)
        .execute();

      const account = await client.accounts.create({
        type: 'express',
        email: store?.storeEmail ?? undefined,
        business_profile: {
          name: store?.name ?? undefined,
        },
        metadata: { companyId, storeId },
      });

      accountId = account.id;

      await this.writeConfig(
        companyId,
        storeId,
        {
          accountId,
          chargesEnabled: account.charges_enabled,
          payoutsEnabled: account.payouts_enabled,
          detailsSubmitted: account.details_submitted,
          country: account.country ?? null,
          defaultCurrency: account.default_currency ?? null,
          connectedAt: new Date().toISOString(),
        },
        { status: 'pending' },
      );
    }

    const link = await client.accountLinks.create({
      account: accountId,
      refresh_url: urls.refreshUrl,
      return_url: urls.returnUrl,
      type: 'account_onboarding',
    });

    return { url: link.url, accountId, expiresAt: link.expires_at };
  }

  /** A one-click link into Stripe's hosted dashboard for an Express account —
   * where the merchant manages payouts, and the reason Express is worth the
   * platform not having to build any of that. */
  async createDashboardLink(companyId: string, storeId: string) {
    const accountId = (await this.getConfig(companyId, storeId)).accountId;
    if (!accountId) {
      throw new BadRequestException('No Stripe account connected');
    }

    const link =
      await this.platformClient().accounts.createLoginLink(accountId);
    return { url: link.url };
  }

  // ── Status ─────────────────────────────────────────────────────────────

  /** Pulls live state from Stripe and mirrors it into config. Called on the
   * settings screen and after the merchant returns from onboarding, so the
   * UI never has to trust a stale local copy. */
  async syncStatus(
    companyId: string,
    storeId: string,
  ): Promise<StripeConnectStatus> {
    const config = await this.getConfig(companyId, storeId);

    if (!config.accountId) {
      return {
        connected: false,
        accountId: null,
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        requirementsDue: [],
        country: null,
        defaultCurrency: null,
        readyForCheckout: false,
      };
    }

    const account = await this.platformClient().accounts.retrieve(
      config.accountId,
    );

    return this.applyAccount(companyId, storeId, account);
  }

  /**
   * Mirrors a Stripe Account object into local config. Shared by syncStatus
   * (pull) and the account.updated webhook (push), so both paths produce
   * identical state.
   */
  async applyAccount(
    companyId: string,
    storeId: string,
    account: Stripe.Account,
  ): Promise<StripeConnectStatus> {
    const requirementsDue = [
      ...(account.requirements?.currently_due ?? []),
      ...(account.requirements?.past_due ?? []),
    ];
    // Stripe lists a key in both buckets while it's overdue; dedupe so the
    // UI doesn't show the same outstanding item twice.
    const uniqueRequirements = [...new Set(requirementsDue)];

    const chargesEnabled = !!account.charges_enabled;

    await this.writeConfig(
      companyId,
      storeId,
      {
        accountId: account.id,
        chargesEnabled,
        payoutsEnabled: !!account.payouts_enabled,
        detailsSubmitted: !!account.details_submitted,
        requirementsDue: uniqueRequirements,
        country: account.country ?? null,
        defaultCurrency: account.default_currency ?? null,
      },
      { status: chargesEnabled ? 'connected' : 'pending' },
    );

    return {
      connected: true,
      accountId: account.id,
      chargesEnabled,
      payoutsEnabled: !!account.payouts_enabled,
      detailsSubmitted: !!account.details_submitted,
      requirementsDue: uniqueRequirements,
      country: account.country ?? null,
      defaultCurrency: account.default_currency ?? null,
      readyForCheckout: chargesEnabled,
    };
  }

  /** Resolves which store a Connect webhook belongs to. Connect events carry
   * the connected account id rather than our ids, so this is the lookup that
   * attributes them — the account's own metadata is the fallback for the
   * window before the config row is written. */
  async findStoreByAccountId(accountId: string) {
    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.method, 'gateway'),
          eq(paymentMethods.provider, 'stripe'),
        ),
      )
      .execute();

    const match = rows.find(
      (r) => ((r.config ?? {}) as StripeConnectConfig)?.accountId === accountId,
    );

    if (!match) return null;
    return { companyId: match.companyId, storeId: match.storeId };
  }

  // ── Disconnect ─────────────────────────────────────────────────────────

  /**
   * Detaches the account locally and disables Stripe at checkout.
   *
   * Deliberately does NOT delete the Stripe account: it holds the merchant's
   * payout history and possibly a pending balance, and an Express account is
   * theirs, not ours to destroy. Reconnecting later re-links the same id.
   */
  async disconnect(companyId: string, storeId: string) {
    await this.writeConfig(
      companyId,
      storeId,
      {
        accountId: null,
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        requirementsDue: [],
        connectedAt: null,
      },
      { status: 'disconnected', isEnabled: false },
    );

    return { disconnected: true };
  }

  getPublishableKey() {
    return getPlatformPublishableKey();
  }
}
