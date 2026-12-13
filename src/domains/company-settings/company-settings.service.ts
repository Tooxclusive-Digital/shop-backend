// src/company-settings/company-settings.service.ts
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { allCompanySettings } from './settings';
import type { CompanySettingSeed } from './settings/types';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companySettings,
  companySubscriptions,
  stores,
  subscriptionAddons,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { asc, eq, sql, and, gte, isNotNull, isNull, lte } from 'drizzle-orm';
import {
  PLUGIN_KEYS,
  PLUGIN_REGISTRY,
  isPluginKey,
  pluginSettingKey,
  pluginStoresSettingKey,
  type PluginKey,
} from './plugins.registry';
import {
  FEATURE_MIN_PLAN,
  planHasFeature,
} from 'src/domains/subscriptions/plan-features.map';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';

/** One store's choices for a perStore plugin, as stored. */
type PluginStoreEntry = { enabled?: boolean; minimum?: number };

/** A store's row on a perStore plugin's page. */
export type PluginStore = {
  storeId: string;
  name: string;
  enabled: boolean;
  /** The store's minimum, for a plugin with storeMinimum; else null. */
  minimum: number | null;
};

@Injectable()
export class CompanySettingsService {
  constructor(
    @Inject(DRIZZLE) private db: db,
    private readonly cache: CacheService,
  ) {}

  private readonly coreSettings: CompanySettingSeed[] = allCompanySettings;

  async syncAllCompanySettings(): Promise<string> {
    const allCompanies = await this.db.select().from(companies).execute();

    for (const company of allCompanies) {
      await this.setCoreSettings(company.id);
    }

    return 'ok';
  }

  async setCoreSettings(companyId: string): Promise<void> {
    if (!this.coreSettings.length) return;

    await this.db
      .insert(companySettings)
      .values(
        this.coreSettings.map((setting) => ({
          companyId,
          key: setting.key,
          value: setting.value,
        })),
      )
      .onConflictDoUpdate({
        target: [companySettings.companyId, companySettings.key],
        set: { value: sql`EXCLUDED.value` },
      })
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
  }

  /**
   * Generic setter (reliable):
   * - Upserts the setting
   * - If key starts with payments., also upserts onboarding.payment_setup_complete
   * - Does it all in one DB transaction
   * - Bumps cache version once
   */
  async setSetting(
    companyId: string,
    key: string,
    value: unknown,
  ): Promise<void> {
    const shouldMarkPaymentSetup =
      key.startsWith('payments.') &&
      key !== 'onboarding.payment_setup_complete' &&
      !key.startsWith('onboarding.');

    await this.db.transaction(async (tx) => {
      await tx
        .insert(companySettings)
        .values({ companyId, key, value })
        .onConflictDoUpdate({
          target: [companySettings.companyId, companySettings.key],
          set: { value: sql`EXCLUDED.value` },
        })
        .execute();

      if (shouldMarkPaymentSetup) {
        await tx
          .insert(companySettings)
          .values({
            companyId,
            key: 'onboarding.payment_setup_complete',
            value: true,
          })
          .onConflictDoUpdate({
            target: [companySettings.companyId, companySettings.key],
            set: { value: sql`EXCLUDED.value` },
          })
          .execute();
      }
    });

    await this.cache.bumpCompanyVersion(companyId);
  }

  /**
   * Cached: get all settings by prefix, e.g. "onboarding."
   * Versioned by company, so bumpCompanyVersion invalidates safely.
   */
  async getSettingsByPrefix(companyId: string, prefix: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['company-settings', 'prefix', prefix],
      async () => {
        const rows = await this.db
          .select()
          .from(companySettings)
          .where(
            and(
              eq(companySettings.companyId, companyId),
              sql`${companySettings.key} LIKE ${prefix + '%'}`,
            ),
          )
          .execute();

        return rows.reduce<Record<string, unknown>>((acc, row) => {
          acc[row.key] = row.value;
          return acc;
        }, {});
      },
    );
  }

  /**
   * Cached: get one setting
   */
  async getSetting(companyId: string, key: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['company-settings', 'key', key],
      async () => {
        const [row] = await this.db
          .select()
          .from(companySettings)
          .where(
            and(
              eq(companySettings.companyId, companyId),
              eq(companySettings.key, key),
            ),
          )
          .limit(1)
          .execute();

        return row ? row.value : null;
      },
    );
  }

  // -----------------------------
  // 2FA Extractor
  // -----------------------------
  async getTwoFactorAuthSetting(companyId: string) {
    const requiredForAdmins = await this.getSetting(
      companyId,
      'security.two_factor_auth_required_for_admins',
    );

    const optionalForStaff = await this.getSetting(
      companyId,
      'security.two_factor_auth_optional_for_staff',
    );

    return {
      twoFactorAuth: !!requiredForAdmins,
      optionalForStaff: !!optionalForStaff,
    };
  }

  /**
   * Whether the company takes bookings: any of its stores does.
   *
   * Read from the stores themselves rather than the copy on
   * company_subscriptions, which can drift from them (a store switched
   * off with the copy left on kept a checklist asking for services).
   * Before the company has a store the copy is all there is: it carries
   * the use case picked at signup, so pass it as signupFlag.
   */
  async takesBookings(
    companyId: string,
    signupFlag: boolean | null | undefined,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({
        hasStore: sql<boolean>`count(*) > 0`,
        anyBookings: sql<boolean>`coalesce(bool_or(${stores.bookingsEnabled}), false)`,
      })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), isNull(stores.deletedAt)))
      .execute();

    if (row?.hasStore) return row.anyBookings === true;
    return signupFlag === true;
  }

  // -----------------------------
  // Onboarding helpers
  // -----------------------------
  /**
   * The setup checklist, shaped to the business.
   *
   * A bookings merchant has no products to add and nothing to ship, so
   * telling them their setup is incomplete until they do both is both
   * wrong and discouraging — the banner would never reach 5 of 5. They
   * get services and availability in place of those two instead.
   *
   * Keyed on takesBookings, as the nav's bookingsEnabled is, so the
   * checklist and the sidebar agree about what kind of business this is.
   */
  async getOnboardingChecklist(companyId: string) {
    const [settings, sub] = await Promise.all([
      this.getSettingsByPrefix(companyId, 'onboarding.'),
      this.db.query.companySubscriptions.findFirst({
        columns: { bookingsEnabled: true },
        where: eq(companySubscriptions.companyId, companyId),
      }),
    ]);
    const bookings = await this.takesBookings(companyId, sub?.bookingsEnabled);

    const common = {
      payment_setup: !!settings['onboarding.payment_setup_complete'],
      online_store_customization:
        !!settings['onboarding.online_store_customization_complete'],
      tax_review: !!settings['onboarding.tax_review_complete'],
    };

    if (bookings) {
      return {
        ...common,
        services_added: !!settings['onboarding.services_added_complete'],
        availability_set: !!settings['onboarding.availability_set_complete'],
      };
    }

    return {
      ...common,
      shipping_setup: !!settings['onboarding.shipping_setup_complete'],
      products_added: !!settings['onboarding.products_added_complete'],
    };
  }

  async getOnboardingOptionalChecklist(companyId: string) {
    const settings = await this.getSettingsByPrefix(companyId, 'onboarding.');

    return {
      checkout_review: !!settings['onboarding.checkout_review_complete'],
      tax_review: !!settings['onboarding.tax_review_complete'],
      team_invite: !!settings['onboarding.team_invite_complete'],
    };
  }

  async markOnboardingStep(
    companyId: string,
    step:
      | 'payment_setup_complete'
      | 'online_store_customization_complete'
      | 'shipping_setup_complete'
      | 'products_added_complete'
      // Bookings-shaped equivalents — see getOnboardingChecklist, which
      // returns this pair instead of products/shipping for a bookings
      // company.
      | 'services_added_complete'
      | 'availability_set_complete'
      | 'checkout_review_complete'
      | 'tax_review_complete'
      | 'team_invite_complete',
    value: boolean = true,
  ) {
    const key = `onboarding.${step}`;
    await this.setSetting(companyId, key, value);
  }

  async getPaymentSettings(companyId: string) {
    const settings = await this.getSettingsByPrefix(companyId, 'payments.');

    return {
      enabled_providers: settings['payments.enabled_providers'] ?? ['paystack'],
      default_provider: settings['payments.default_provider'] ?? 'paystack',
      manual_payment_methods: settings['payments.manual_payment_methods'] ?? [],
      allow_partial_payments:
        settings['payments.allow_partial_payments'] ?? false,
    };
  }

  async getSecuritySettings(companyId: string) {
    const settings = await this.getSettingsByPrefix(companyId, 'security.');

    return {
      two_factor_auth_required_for_admins:
        settings['security.two_factor_auth_required_for_admins'] ?? false,

      two_factor_auth_optional_for_staff:
        settings['security.two_factor_auth_optional_for_staff'] ?? true,

      session_timeout_minutes:
        settings['security.session_timeout_minutes'] ?? 60 * 8,

      allowed_ip_ranges: settings['security.allowed_ip_ranges'] ?? [],

      rate_limit: {
        enabled: settings['security.rate_limit.enabled'] ?? true,
        window_seconds: settings['security.rate_limit.window_seconds'] ?? 60,
        max_requests: settings['security.rate_limit.max_requests'] ?? 120,
      },
    };
  }

  async getCheckoutSettings(companyId: string) {
    const settings = await this.getSettingsByPrefix(companyId, 'checkout.');

    return {
      allow_guest_checkout: settings['checkout.allow_guest_checkout'] ?? true,
      require_phone: settings['checkout.require_phone'] ?? false,
      require_company_name: settings['checkout.require_company_name'] ?? false,
      enable_order_comments: settings['checkout.enable_order_comments'] ?? true,
      auto_capture_payment: settings['checkout.auto_capture_payment'] ?? true,
      currency_mode: settings['checkout.currency_mode'] ?? 'single',
      cart_ttl_minutes: settings['checkout.cart_ttl_minutes'] ?? 60 * 24,
    };
  }

  // ── Plugins ────────────────────────────────────────────────────────
  //
  // Opt-in features, stored under the `plugins.` prefix. See
  // plugins.registry.ts for why they live here rather than as columns.

  /**
   * Every plugin's on/off state, with registry defaults filling in any
   * key the merchant has never touched — so a caller never has to know
   * whether a row exists.
   */
  async getPlugins(
    companyId: string,
    /**
     * Needed only for plugins a plan turns on regardless of the setting
     * — invoicing on Enterprise. Callers that do not have the plan to
     * hand get the setting-only answer, which is correct for every
     * other plugin.
     */
    planName?: string | null,
  ): Promise<Record<PluginKey, boolean>> {
    // Two reads, because not every plugin lives under the prefix:
    // invoicing keeps its original billing.invoicing_enabled key rather
    // than being migrated (see plugins.registry.ts). Fetching those
    // individually is a cached lookup each, and there is one of them.
    const [stored, ...offPrefix] = await Promise.all([
      this.getSettingsByPrefix(companyId, 'plugins.'),
      ...PLUGIN_KEYS.filter((k) => PLUGIN_REGISTRY[k].settingKey).map(
        async (k) =>
          [
            PLUGIN_REGISTRY[k].settingKey!,
            await this.getSetting(companyId, PLUGIN_REGISTRY[k].settingKey!),
          ] as const,
      ),
    ]);

    for (const [key, value] of offPrefix) {
      if (value !== undefined && value !== null) stored[key] = value;
    }

    const addons = await this.getAddonPlugins(companyId);

    return PLUGIN_KEYS.reduce(
      (acc, key) => {
        const def = PLUGIN_REGISTRY[key];

        // Before everything else: no setting or plan turns on something
        // the company isn't paying for.
        if (def.requiresAddon && !addons.has(key)) {
          acc[key] = false;
          return acc;
        }

        if (planName && def.alwaysOnForPlans?.includes(planName)) {
          acc[key] = true;
          return acc;
        }

        const value = stored[pluginSettingKey(key)];
        acc[key] = value === undefined ? def.default : value === true;
        return acc;
      },
      {} as Record<PluginKey, boolean>,
    );
  }

  /**
   * Plugins the company has an active add-on for today
   * (`subscription_addons.grants_plugin`, `starts_at` ≤ today ≤ `ends_at`).
   *
   * Cached for ten minutes and keyed by day, so an add-on's end date takes
   * effect by itself and a new add-on row (written by hand) shows up within
   * ten minutes. There is no expiry job to forget to run.
   */
  private async getAddonPlugins(companyId: string): Promise<Set<PluginKey>> {
    const today = new Date().toISOString().slice(0, 10);

    const keys = await this.cache.getOrSetVersioned(
      companyId,
      ['plugin-addons', today],
      async () => {
        const rows = await this.db
          .select({ plugin: subscriptionAddons.grantsPlugin })
          .from(subscriptionAddons)
          .where(
            and(
              eq(subscriptionAddons.companyId, companyId),
              isNotNull(subscriptionAddons.grantsPlugin),
              lte(subscriptionAddons.startsAt, today),
              gte(subscriptionAddons.endsAt, today),
            ),
          )
          .execute();

        return rows.map((r) => r.plugin as string);
      },
      { ttlSeconds: 600 },
    );

    return new Set(keys.filter(isPluginKey));
  }

  /**
   * The plan this company is on, for the handful of plugins a plan
   * turns on regardless of the setting.
   */
  private async getPlanName(companyId: string): Promise<string | null> {
    // An explicit join, not a `with`: company_subscriptions has no
    // declared relation to subscription_plans, so the relational form
    // typechecks and then fails at runtime.
    const [row] = await this.db
      .select({ name: subscriptionPlans.name })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1)
      .execute();

    return row?.name ?? null;
  }

  /**
   * Whether the company's plan allows a plugin with a planFeature, the
   * way PlanGuard decides for a page: a trial has everything, a lapsed
   * plan nothing. True for a plugin without one.
   */
  private async planAllowsPlugin(
    companyId: string,
    key: PluginKey,
  ): Promise<boolean> {
    const feature = PLUGIN_REGISTRY[key].planFeature;
    if (!feature) return true;
    const [sub] = await this.db
      .select({
        status: companySubscriptions.status,
        currentPeriodEnd: companySubscriptions.currentPeriodEnd,
        trialEndsAt: companySubscriptions.trialEndsAt,
        planName: subscriptionPlans.name,
      })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1)
      .execute();
    if (!sub || !isSubscriptionUsable(sub)) return false;
    if (sub.status === 'trialing') return true;
    return planHasFeature(sub.planName, feature);
  }

  /** One plugin's state — the check enforcement points use. */
  async isPluginEnabled(companyId: string, key: PluginKey): Promise<boolean> {
    // Resolve the plan only for plugins a plan can force on — otherwise
    // invoicing would read as off for an Enterprise company that never
    // saved the setting.
    const planName = PLUGIN_REGISTRY[key].alwaysOnForPlans
      ? await this.getPlanName(companyId)
      : null;
    const plugins = await this.getPlugins(companyId, planName);
    return plugins[key];
  }

  /**
   * State plus how much would break if each were turned off.
   *
   * The Features screen needs the count to disable the toggle and say
   * why, rather than letting the merchant tap it and get an error — so
   * this is the read that screen uses, and setPlugin's own check is the
   * authority the UI cannot bypass.
   */
  async getPluginsWithUsage(companyId: string) {
    // Resolved here rather than asked of every caller: only invoicing
    // needs it, and a sidebar that hid Invoices from an Enterprise
    // merchant would be a worse bug than one extra cached read.
    const enabled = await this.getPlugins(
      companyId,
      await this.getPlanName(companyId),
    );

    const addons = await this.getAddonPlugins(companyId);

    return Promise.all(
      PLUGIN_KEYS.map(async (key) => {
        const def = PLUGIN_REGISTRY[key];
        const planAllows = await this.planAllowsPlugin(companyId, key);
        // Only worth counting for something currently on: a disabled
        // plugin cannot be disabled again, and the count is a query per
        // plugin we would otherwise run on every page load.
        const inUseCount = enabled[key]
          ? await def.countInUse(this.db, companyId)
          : 0;

        return {
          key,
          label: def.label,
          description: def.description,
          enabled: enabled[key],
          inUseCount,
          canDisable: inUseCount === 0,
          inUseReason: inUseCount > 0 ? def.inUseReason(inUseCount) : null,
          // A paid add-on the company doesn't have: the screen shows it
          // locked, with who to contact, instead of a working switch.
          requiresAddon: def.requiresAddon === true,
          // Below the plan a plugin needs, the screen names the plan
          // instead of offering Activate.
          requiredPlan:
            def.planFeature && !planAllows
              ? FEATURE_MIN_PLAN[def.planFeature]
              : null,
          available: (!def.requiresAddon || addons.has(key)) && planAllows,
        };
      }),
    );
  }

  /**
   * Turn a plugin on or off.
   *
   * Turning on is always safe. Turning off is refused while anything a
   * customer can still see depends on it — a barcode on a shelf, points
   * someone earned, a payment link already sent. The merchant has to
   * clear those first, which is deliberate: the alternative is silently
   * breaking something outside the app.
   */
  async setPlugin(
    companyId: string,
    key: PluginKey,
    enabled: boolean,
  ): Promise<void> {
    const def = PLUGIN_REGISTRY[key];
    if (
      enabled &&
      def.requiresAddon &&
      !(await this.getAddonPlugins(companyId)).has(key)
    ) {
      throw new BadRequestException(
        `${def.label} is a paid add-on. Contact SalesCenta to add it to your account.`,
      );
    }
    if (
      enabled &&
      def.planFeature &&
      !(await this.planAllowsPlugin(companyId, key))
    ) {
      throw new BadRequestException(
        `${def.label} needs the ${FEATURE_MIN_PLAN[def.planFeature]} plan or higher.`,
      );
    }

    if (!enabled) {
      const inUse = await PLUGIN_REGISTRY[key].countInUse(this.db, companyId);
      if (inUse > 0) {
        throw new ConflictException(PLUGIN_REGISTRY[key].inUseReason(inUse));
      }
    }

    await this.setSetting(companyId, pluginSettingKey(key), enabled);
  }

  // ── Plugins store by store (PluginDefinition.perStore) ────────────────

  private async pluginStoreMap(
    companyId: string,
    key: PluginKey,
  ): Promise<Record<string, PluginStoreEntry>> {
    if (!PLUGIN_REGISTRY[key].perStore) return {};
    const value = await this.getSetting(companyId, pluginStoresSettingKey(key));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, PluginStoreEntry>)
      : {};
  }

  /** The store's pick, else the company-wide one it replaced, else the default. */
  private async storeMinimum(
    companyId: string,
    key: PluginKey,
    entry: PluginStoreEntry | undefined,
  ): Promise<number | null> {
    const rule = PLUGIN_REGISTRY[key].storeMinimum;
    if (!rule) return null;
    if (entry?.minimum !== undefined && rule.options.includes(entry.minimum)) {
      return entry.minimum;
    }
    if (rule.legacyKey) {
      const legacy = Number(await this.getSetting(companyId, rule.legacyKey));
      if (rule.options.includes(legacy)) return legacy;
    }
    return rule.default;
  }

  /**
   * A plugin's state at one store: on for the company and not switched
   * off there. A store with no choice saved has it, so a new shop does
   * too. With no store to hand, the company's state.
   */
  async pluginForStore(
    companyId: string,
    key: PluginKey,
    storeId: string | null | undefined,
  ): Promise<{ enabled: boolean; minimum: number | null }> {
    if (!(await this.isPluginEnabled(companyId, key))) {
      return { enabled: false, minimum: null };
    }
    const entry = storeId
      ? (await this.pluginStoreMap(companyId, key))[storeId]
      : undefined;
    return {
      enabled: entry?.enabled !== false,
      minimum: await this.storeMinimum(companyId, key, entry),
    };
  }

  /**
   * On at the store and allowed by the plan, for callers outside the
   * feature's own code (an email deciding whether to show a tracking
   * number). The feature itself checks its plan its own way.
   */
  async pluginUsableAtStore(
    companyId: string,
    key: PluginKey,
    storeId: string | null | undefined,
  ): Promise<boolean> {
    if (!(await this.isPluginOnForStore(companyId, key, storeId))) {
      return false;
    }
    return this.planAllowsPlugin(companyId, key);
  }

  async isPluginOnForStore(
    companyId: string,
    key: PluginKey,
    storeId: string | null | undefined,
  ): Promise<boolean> {
    return (await this.pluginForStore(companyId, key, storeId)).enabled;
  }

  private assertPerStore(key: PluginKey) {
    if (!PLUGIN_REGISTRY[key].perStore) {
      throw new BadRequestException(
        `${PLUGIN_REGISTRY[key].label} is the same for every store.`,
      );
    }
  }

  /** Every store with its choices, for the plugin's page. */
  async getPluginStores(
    companyId: string,
    key: PluginKey,
  ): Promise<PluginStore[]> {
    this.assertPerStore(key);
    const [rows, map] = await Promise.all([
      this.db
        .select({ id: stores.id, name: stores.name })
        .from(stores)
        .where(and(eq(stores.companyId, companyId), isNull(stores.deletedAt)))
        .orderBy(asc(stores.createdAt))
        .execute(),
      this.pluginStoreMap(companyId, key),
    ]);
    return Promise.all(
      rows.map(async (store) => ({
        storeId: store.id,
        name: store.name,
        enabled: map[store.id]?.enabled !== false,
        minimum: await this.storeMinimum(companyId, key, map[store.id]),
      })),
    );
  }

  /**
   * Switch a plugin on or off at one store, or set its minimum there.
   * Merged into the stored map in one statement, so two stores changed at
   * once don't overwrite each other.
   */
  async setPluginStore(
    companyId: string,
    key: PluginKey,
    storeId: string,
    patch: PluginStoreEntry,
  ): Promise<PluginStore[]> {
    this.assertPerStore(key);
    const rule = PLUGIN_REGISTRY[key].storeMinimum;
    if (
      patch.minimum !== undefined &&
      !(rule && rule.options.includes(patch.minimum))
    ) {
      throw new BadRequestException(
        rule
          ? `Pick one of ${rule.options.join(', ')}.`
          : `${PLUGIN_REGISTRY[key].label} has no minimum.`,
      );
    }
    const [store] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(
        and(
          eq(stores.companyId, companyId),
          eq(stores.id, storeId),
          isNull(stores.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');

    const countAtStore = PLUGIN_REGISTRY[key].countInUseAtStore;
    if (patch.enabled === false && countAtStore) {
      const inUse = await countAtStore(this.db, companyId, storeId);
      if (inUse > 0) {
        throw new ConflictException(PLUGIN_REGISTRY[key].inUseReason(inUse));
      }
    }

    const change: PluginStoreEntry = {};
    if (patch.enabled !== undefined) change.enabled = patch.enabled;
    if (patch.minimum !== undefined) change.minimum = patch.minimum;
    const changeJson = JSON.stringify(change);

    await this.db
      .insert(companySettings)
      .values({
        companyId,
        key: pluginStoresSettingKey(key),
        value: { [storeId]: change },
      })
      .onConflictDoUpdate({
        target: [companySettings.companyId, companySettings.key],
        set: {
          value: sql`coalesce(${companySettings.value}, '{}'::jsonb) || jsonb_build_object(${storeId}::text, coalesce(${companySettings.value} -> ${storeId}::text, '{}'::jsonb) || ${changeJson}::jsonb)`,
        },
      })
      .execute();
    await this.cache.bumpCompanyVersion(companyId);

    return this.getPluginStores(companyId, key);
  }
}
