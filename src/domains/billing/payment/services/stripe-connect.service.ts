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

/**
 * Whether Stripe can take a charge for this config — the same two checks
 * requireAccountId makes, as a yes/no for callers that filter rather than
 * throw. A row left over from the old key model has no accountId, so it
 * fails here even if it's still switched on.
 */
export function stripeCanCharge(
  config: StripeConnectConfig | null | undefined,
): boolean {
  return !!config?.accountId && config.chargesEnabled !== false;
}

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
    return new Stripe(getPlatformSecretKey(), {
      // Combining Express Dashboard access with Managed Risk
      // (losses_collector: 'stripe') — this platform's actual Connect
      // configuration — is in Stripe's public preview and only exists
      // under this specific preview API version; the SDK's own pinned
      // default (2026-07-29.dahlia, see node_modules/stripe/cjs/
      // apiVersion.js) predates it and gets "This account configuration
      // is not supported" back from every request against this account
      // type, not just creation. Cast past LatestApiVersion's literal
      // type — that type only reflects the SDK build's own pinned
      // version, so it doesn't (and can't) know about a preview string
      // released after the package was built.
      apiVersion: '2026-08-26.preview' as Stripe.LatestApiVersion,
    });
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
    const config = await this.getConfig(companyId, storeId);

    const [store] = await this.db
      .select()
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();

    // Stripe doesn't support v2 merchant accounts in Nigeria at all yet
    // ("configuration.merchant is currently unavailable in NG for your
    // platform") — confirmed by an actual API error, not a guess. Gated on
    // the store's own default currency rather than a hardcoded country,
    // per instruction — every merchant on this platform is Nigerian today
    // (see project_country_assumptions memory), so this reads as "Stripe
    // isn't available yet" rather than silently failing with Stripe's own
    // cryptic error, or blocking it for every merchant regardless of market.
    //
    // Checked before platformClient() is ever constructed (not just
    // before the account.create call) — a store that can never use Stripe
    // shouldn't depend on STRIPE_PLATFORM_SECRET_KEY being configured at
    // all to get a clear answer.
    if (store?.defaultCurrency === 'NGN') {
      throw new BadRequestException(
        'Stripe Connect is not yet available for stores priced in NGN. Use Paystack for this store instead.',
      );
    }

    const client = this.platformClient();
    let accountId = config.accountId ?? null;

    if (!accountId) {
      // Accounts v2 — the platform's Stripe dashboard is configured for
      // Express Dashboard access with Stripe-managed risk (losses_collector:
      // 'stripe'), which Stripe only allows through v2/core/accounts. The
      // legacy `type: 'express'` (v1 Accounts) is rejected outright once a
      // platform is configured this way — v2 has no `type` field at all;
      // `dashboard` + `defaults.responsibilities` together replace it.
      const account = await client.v2.core.accounts.create({
        display_name: store?.name ?? undefined,
        contact_email: store?.storeEmail ?? undefined,
        dashboard: 'express',
        identity: {
          // Only reached for a non-NGN store now (see the currency gate
          // above). No real per-store country field exists yet (tracked
          // in project_country_assumptions) — don't be tempted to read
          // stores.locale instead, it's 'en-NG' on every store in
          // production regardless of actual country (a setup-client
          // default that was never fixed, not real signal). 'us' here is
          // a known, narrow stopgap for the one gap that's actually
          // unblocked (currency), not a second guess at country.
          country: 'us',
        },
        defaults: {
          responsibilities: {
            fees_collector: 'stripe',
            losses_collector: 'stripe',
            // No requirements_collector here — this SDK version's create
            // params don't accept it (only the read-side Account type
            // exposes it); Express Dashboard + Stripe-managed risk implies
            // Stripe collects requirements too, without a separate flag.
          },
        },
        configuration: {
          merchant: {
            capabilities: {
              card_payments: { requested: true },
            },
          },
        },
        metadata: { companyId, storeId },
      });

      accountId = account.id;

      await this.writeConfig(
        companyId,
        storeId,
        {
          accountId,
          // Freshly created, nothing submitted or active yet — applyAccount
          // (via syncStatus right after onboarding, or the requirements
          // webhook) fills these in for real once Stripe has something to
          // report; recorded as false/null here rather than reading fields
          // a brand-new v2 account response doesn't carry.
          chargesEnabled: false,
          payoutsEnabled: false,
          detailsSubmitted: false,
          country: account.identity?.country ?? null,
          defaultCurrency: account.defaults?.currency ?? null,
          connectedAt: new Date().toISOString(),
        },
        { status: 'pending' },
      );
    }

    // Account Links (v1 resource) remain the tool for onboarding even for a
    // v2-created account — account ids are shared across both APIs, and
    // Stripe has not introduced a v2-specific onboarding-link endpoint.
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

    // include is required to get configuration.merchant and requirements
    // back at all — a bare retrieve() returns neither, unlike v1 where they
    // were always present on the Account object.
    const account = await this.platformClient().v2.core.accounts.retrieve(
      config.accountId,
      { include: ['configuration.merchant', 'requirements'] },
    );

    return this.applyAccount(companyId, storeId, account);
  }

  /**
   * Mirrors a Stripe v2 Account object into local config. Shared by
   * syncStatus (pull) and the account-requirements-updated thin-event
   * webhook (push), so both paths produce identical state.
   */
  async applyAccount(
    companyId: string,
    storeId: string,
    account: Stripe.V2.Core.Account,
  ): Promise<StripeConnectStatus> {
    // v2 requirements are a list of entries (each with its own description/
    // deadline/errors), not v1's flat currently_due/past_due string arrays —
    // richer, but requirementsDue's contract (string[] for the UI) only
    // needs the human-readable description of each still-outstanding one.
    const requirementsDue = (account.requirements?.entries ?? []).map(
      (e) => e.description,
    );
    const uniqueRequirements = [...new Set(requirementsDue)];
    const detailsSubmitted = uniqueRequirements.length === 0;

    const merchantCapabilities = account.configuration?.merchant?.capabilities;
    const chargesEnabled =
      merchantCapabilities?.card_payments?.status === 'active';
    const payoutsEnabled =
      merchantCapabilities?.stripe_balance?.payouts?.status === 'active';

    await this.writeConfig(
      companyId,
      storeId,
      {
        accountId: account.id,
        chargesEnabled,
        payoutsEnabled,
        detailsSubmitted,
        requirementsDue: uniqueRequirements,
        country: account.identity?.country ?? null,
        defaultCurrency: account.defaults?.currency ?? null,
      },
      // Connecting is how Stripe gets switched on — the admin card has
      // no on/off switch, only connect and disconnect (which switches it
      // off). Without this a freshly connected store never offered Stripe
      // at checkout. Only ever turned on here: if Stripe later restricts
      // the account, checkout hides it via stripeCanCharge instead.
      {
        status: chargesEnabled ? 'connected' : 'pending',
        ...(chargesEnabled ? { isEnabled: true } : {}),
      },
    );

    return {
      connected: true,
      accountId: account.id,
      chargesEnabled,
      payoutsEnabled,
      detailsSubmitted,
      requirementsDue: uniqueRequirements,
      country: account.identity?.country ?? null,
      defaultCurrency: account.defaults?.currency ?? null,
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
