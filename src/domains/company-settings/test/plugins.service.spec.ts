import { BadRequestException, ConflictException } from '@nestjs/common';
import { CompanySettingsService } from '../company-settings.service';
import {
  PLUGIN_REGISTRY,
  PLUGIN_KEYS,
  pluginMapForClient,
  pluginsForClient,
  type PluginKey,
} from '../plugins.registry';
import { runWithAppVersion } from 'src/infrastructure/app-version/app-version';

/**
 * The disable guard is the only thing standing between a merchant and
 * silently breaking something outside the app — a barcode already on a
 * shelf, points a customer earned, a payment link already sent. Turning
 * a plugin ON is always safe; every test here is about refusing to turn
 * one OFF at the wrong moment, and about defaults resolving when the
 * merchant has never touched the setting.
 */

const COMPANY = 'company-1';

function makeService(opts: {
  stored?: Record<string, unknown>;
  inUse?: number;
  /** Values for keys that live outside the `plugins.` prefix. */
  offPrefix?: Record<string, unknown>;
  /** The company's plan, for plugins a plan turns on outright. */
  planName?: string | null;
  /** Plugins the company has an active add-on for. */
  addons?: string[];
  /** Whether the plan has what a plugin with a planFeature needs. */
  planAllows?: boolean;
}) {
  const setSetting = jest.fn().mockResolvedValue(undefined);
  const service = Object.create(
    CompanySettingsService.prototype,
  ) as CompanySettingsService;

  (service as unknown as { db: unknown }).db = {};
  // A fresh object each call: getPlugins writes off-prefix values into
  // what this returns, and a shared literal would leak between tests.
  service.getSettingsByPrefix = jest
    .fn()
    .mockImplementation(async () => ({ ...(opts.stored ?? {}) }));
  // Invoicing reads billing.invoicing_enabled rather than a plugins.*
  // key, so getPlugins fetches it individually.
  service.getSetting = jest
    .fn()
    .mockImplementation(
      async (_c: string, key: string) => opts.offPrefix?.[key] ?? null,
    );
  service.setSetting = setSetting;
  (
    service as unknown as { getPlanName: () => Promise<string | null> }
  ).getPlanName = jest.fn().mockResolvedValue(opts.planName ?? null);
  (
    service as unknown as { getAddonPlugins: () => Promise<Set<string>> }
  ).getAddonPlugins = jest
    .fn()
    .mockImplementation(async () => new Set(opts.addons ?? []));
  (
    service as unknown as { planAllowsPlugin: () => Promise<boolean> }
  ).planAllowsPlugin = jest.fn().mockResolvedValue(opts.planAllows ?? true);

  // Every registry entry's real count query is replaced — the queries
  // themselves are exercised against the database elsewhere; what is
  // under test is what the service does with the number.
  for (const key of PLUGIN_KEYS) {
    jest
      .spyOn(PLUGIN_REGISTRY[key], 'countInUse')
      .mockResolvedValue(opts.inUse ?? 0);
  }

  return { service, setSetting };
}

afterEach(() => jest.restoreAllMocks());

describe('plugins', () => {
  describe('getPlugins', () => {
    it('falls back to the registry default when the merchant has no row', async () => {
      const { service } = makeService({ stored: {} });

      const plugins = await service.getPlugins(COMPANY);

      expect(plugins.barcodes).toBe(PLUGIN_REGISTRY.barcodes.default);
      expect(plugins.loyalty).toBe(PLUGIN_REGISTRY.loyalty.default);
    });

    it('prefers a stored value over the default', async () => {
      const { service } = makeService({
        stored: { 'plugins.barcodes': true },
      });

      const plugins = await service.getPlugins(COMPANY);

      expect(plugins.barcodes).toBe(true);
    });

    it('treats a stored false as off, not as missing', async () => {
      // Distinct from the key being absent: a merchant who explicitly
      // turned something off must not have a truthy default applied
      // back over the top of that decision.
      const { service } = makeService({
        stored: { 'plugins.blog': false },
      });

      const plugins = await service.getPlugins(COMPANY);

      expect(plugins.blog).toBe(false);
    });

    it('reads a plugin whose key lives outside the plugins. prefix', async () => {
      // Invoicing predates this registry and keeps
      // billing.invoicing_enabled, so a prefix read alone would report
      // it as off for a merchant who has it on.
      const { service } = makeService({
        offPrefix: { 'billing.invoicing_enabled': true },
      });

      const plugins = await service.getPlugins(COMPANY);

      expect(plugins.invoicing).toBe(true);
    });

    it('is on for a plan that includes it, with no setting written', async () => {
      // Enterprise has had invoicing unconditionally since long before
      // this registry, so resolving from the setting alone would hide
      // Invoices from an Enterprise merchant who never wrote the key.
      const { service } = makeService({});

      const plugins = await service.getPlugins(COMPANY, 'Enterprise');

      expect(plugins.invoicing).toBe(true);
    });

    it('leaves other plugins alone on that plan', async () => {
      const { service } = makeService({});

      const plugins = await service.getPlugins(COMPANY, 'Enterprise');

      expect(plugins.barcodes).toBe(false);
    });

    it('returns every key in the registry', async () => {
      const { service } = makeService({});

      const plugins = await service.getPlugins(COMPANY);

      expect(Object.keys(plugins).sort()).toEqual([...PLUGIN_KEYS].sort());
    });
  });

  describe('setPlugin', () => {
    it('enables without consulting the in-use count', async () => {
      // Turning on is always safe, so the count query should not even
      // run — it is a table scan per plugin we do not need.
      const { service, setSetting } = makeService({ inUse: 99 });

      await service.setPlugin(COMPANY, 'barcodes', true);

      expect(PLUGIN_REGISTRY.barcodes.countInUse).not.toHaveBeenCalled();
      expect(setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.barcodes',
        true,
      );
    });

    it('disables when nothing depends on it', async () => {
      const { service, setSetting } = makeService({ inUse: 0 });

      await service.setPlugin(COMPANY, 'barcodes', false);

      expect(setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.barcodes',
        false,
      );
    });

    it('refuses to disable while something still depends on it', async () => {
      const { service, setSetting } = makeService({ inUse: 3 });

      await expect(
        service.setPlugin(COMPANY, 'payment_links', false),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(setSetting).not.toHaveBeenCalled();
    });

    it('names what is at risk rather than stating a rule', async () => {
      const { service } = makeService({ inUse: 3 });

      await expect(
        service.setPlugin(COMPANY, 'payment_links', false),
      ).rejects.toThrow(/3 payment links are still live/);
    });
  });

  describe('getPluginsWithUsage', () => {
    it('reports a plugin as undisableable while in use', async () => {
      const { service } = makeService({
        stored: { 'plugins.loyalty': true },
        inUse: 5,
      });

      const rows = await service.getPluginsWithUsage(COMPANY);
      const loyalty = rows.find((r) => r.key === 'loyalty')!;

      expect(loyalty.canDisable).toBe(false);
      expect(loyalty.inUseCount).toBe(5);
      expect(loyalty.inUseReason).toMatch(/unspent points/);
    });

    it('does not count usage for a plugin that is already off', async () => {
      // A disabled plugin cannot be disabled again, and this runs on
      // every load of the Features screen — one query per plugin adds up.
      const { service } = makeService({
        stored: { 'plugins.loyalty': false },
        inUse: 5,
      });

      const rows = await service.getPluginsWithUsage(COMPANY);
      const loyalty = rows.find((r) => r.key === 'loyalty')!;

      expect(PLUGIN_REGISTRY.loyalty.countInUse).not.toHaveBeenCalled();
      expect(loyalty.inUseCount).toBe(0);
      expect(loyalty.inUseReason).toBeNull();
    });

    it('names the plan a plugin needs, below that plan', async () => {
      const below = makeService({ planAllows: false });
      const deliveries = (
        await below.service.getPluginsWithUsage(COMPANY)
      ).find((r) => r.key === 'deliveries')!;
      expect(deliveries.available).toBe(false);
      expect(deliveries.requiredPlan).toBe('Growth');

      const on = makeService({ planAllows: true });
      const ok = (await on.service.getPluginsWithUsage(COMPANY)).find(
        (r) => r.key === 'deliveries',
      )!;
      expect(ok.available).toBe(true);
      expect(ok.requiredPlan).toBeNull();
    });
  });

  describe('abandoned_carts', () => {
    it('is off unless the merchant turned it on', async () => {
      // The one plugin that sends rather than shows: the sweep mails a
      // merchant's customers every half hour, so defaulting it on would
      // opt them into contacting people who never heard from them.
      const { service } = makeService({});

      const plugins = await service.getPlugins(COMPANY);

      expect(plugins.abandoned_carts).toBe(false);
    });

    it('is freely disableable', async () => {
      // Stopping future sends breaks nothing: carts stay recorded, and
      // an email already sent cannot be unsent.
      const { service, setSetting } = makeService({ inUse: 0 });

      await service.setPlugin(COMPANY, 'abandoned_carts', false);

      expect(setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.abandoned_carts',
        false,
      );
    });
  });

  describe('blog', () => {
    it('is always disableable', async () => {
      // Published posts are served from the storefront whether or not
      // the editor is reachable, so turning this off hides a tool rather
      // than breaking anything a reader sees.
      jest.restoreAllMocks();
      const { service, setSetting } = makeService({});
      (PLUGIN_REGISTRY.blog.countInUse as jest.Mock).mockRestore?.();

      await service.setPlugin(COMPANY, 'blog', false);

      expect(setSetting).toHaveBeenCalledWith(COMPANY, 'plugins.blog', false);
    });
  });

  describe('a plugin sold as an add-on (follow_ups)', () => {
    it('is off without the add-on, even if the setting says on', async () => {
      // A setting left on from an add-on that has since ended must not
      // keep the feature running unpaid.
      const { service } = makeService({
        stored: { 'plugins.follow_ups': true },
      });

      const plugins = await service.getPlugins(COMPANY, 'Enterprise');

      expect(plugins.follow_ups).toBe(false);
    });

    it('follows the setting while the add-on is active', async () => {
      const on = makeService({
        stored: { 'plugins.follow_ups': true },
        addons: ['follow_ups'],
      });
      const untouched = makeService({ addons: ['follow_ups'] });

      expect((await on.service.getPlugins(COMPANY)).follow_ups).toBe(true);
      // The add-on makes it available; the merchant still turns it on.
      expect((await untouched.service.getPlugins(COMPANY)).follow_ups).toBe(
        false,
      );
    });

    it('cannot be turned on without the add-on', async () => {
      const { service, setSetting } = makeService({});

      await expect(
        service.setPlugin(COMPANY, 'follow_ups', true),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.setPlugin(COMPANY, 'follow_ups', true),
      ).rejects.toThrow(/Follow-ups is a paid add-on/);
      expect(setSetting).not.toHaveBeenCalled();
    });

    it('can be turned on with the add-on, and off at any time', async () => {
      const withAddon = makeService({ addons: ['follow_ups'] });
      await withAddon.service.setPlugin(COMPANY, 'follow_ups', true);
      expect(withAddon.setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.follow_ups',
        true,
      );

      const without = makeService({});
      await without.service.setPlugin(COMPANY, 'follow_ups', false);
      expect(without.setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.follow_ups',
        false,
      );
    });

    it('shows as locked on the Plugins screen without the add-on', async () => {
      const without = await makeService({}).service.getPluginsWithUsage(
        COMPANY,
      );
      const withAddon = await makeService({
        addons: ['follow_ups'],
      }).service.getPluginsWithUsage(COMPANY);

      expect(without.find((r) => r.key === 'follow_ups')).toMatchObject({
        requiresAddon: true,
        available: false,
        enabled: false,
      });
      expect(withAddon.find((r) => r.key === 'follow_ups')).toMatchObject({
        requiresAddon: true,
        available: true,
      });
      // Everything else is available as before.
      expect(without.find((r) => r.key === 'barcodes')).toMatchObject({
        requiresAddon: false,
        available: true,
      });
    });
  });
});

// The eight plugins every version of the app knows.
const APP_KNOWS = [
  'abandoned_carts',
  'barcodes',
  'blog',
  'bundles',
  'campaigns',
  'invoicing',
  'loyalty',
  'payment_links',
];

describe('pluginsForClient', () => {
  const rows = PLUGIN_KEYS.map((key) => ({ key }));
  const keys = (ua: string | undefined) =>
    pluginsForClient(rows, ua).map((r) => r.key);

  it('gives a browser (the admin) every plugin', () => {
    expect(
      keys(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      ),
    ).toEqual(PLUGIN_KEYS);
  });

  it('gives an app that sends no version (1.1.1) only the plugins it can show', () => {
    for (const ua of [
      'okhttp/4.12.0',
      'SalesCenta/12 CFNetwork/1568.200.51 Darwin/24.1.0',
      undefined,
    ]) {
      expect(keys(ua)).not.toContain('follow_ups');
      expect(keys(ua)).toContain('invoicing');
    }
  });

  // 1.1.1's Plugins screen crashes on a key it doesn't know, so a new
  // plugin never reaches it: it gets the eight it shipped with, however
  // many are added later.
  it('gives 1.1.1 only the plugins it knows', () => {
    expect([...keys('okhttp/4.12.0')].sort()).toEqual(APP_KNOWS);
  });

  // 2.0.x skips unknown keys on its Plugins screen but counts every plugin
  // that's off for its Plugins badge, so it gets only what it can list.
  it('gives 2.0.x only the plugins it knows', () => {
    for (const ua of [
      'okhttp/4.12.0',
      'SalesCenta/14 CFNetwork/3826.600.41 Darwin/25.0.0',
    ]) {
      for (const version of ['2.0.0', '2.0.2']) {
        expect(runWithAppVersion(version, () => [...keys(ua)].sort())).toEqual(
          APP_KNOWS,
        );
      }
    }
  });
});

describe('pluginMapForClient', () => {
  const map = Object.fromEntries(
    PLUGIN_KEYS.map((key) => [key, false]),
  ) as Record<PluginKey, boolean>;

  it('gives the admin every plugin', () => {
    expect(
      Object.keys(pluginMapForClient(map, 'Mozilla/5.0 (Macintosh)')),
    ).toEqual(PLUGIN_KEYS);
  });

  it("drops the plugins the app can't show, so its badge counts only what it lists", () => {
    const forApp = runWithAppVersion('2.0.2', () =>
      pluginMapForClient(map, 'okhttp/4.12.0'),
    );
    expect(Object.keys(forApp).sort()).toEqual(APP_KNOWS);
    expect(forApp).not.toHaveProperty('reviews');
    expect(forApp).not.toHaveProperty('bought_by');
    expect(forApp).not.toHaveProperty('follow_ups');
  });
});
