import { BadRequestException } from '@nestjs/common';
import { CompanySettingsService } from '../company-settings.service';
import type { PluginKey } from '../plugins.registry';

/**
 * Reviews and Bought by can be switched off store by store, and Bought
 * by's minimum is picked per store. The choices live in one setting per
 * plugin, plugins.<key>.stores; a store with no entry has the plugin.
 */

const COMPANY = 'company-1';
const SHOP_A = 'store-a';
const SHOP_B = 'store-b';

function makeService(opts: {
  on?: Partial<Record<PluginKey, boolean>>;
  settings?: Record<string, unknown>;
}) {
  const service = Object.create(
    CompanySettingsService.prototype,
  ) as CompanySettingsService;
  service.isPluginEnabled = jest
    .fn()
    .mockImplementation(async (_c: string, key: PluginKey) => !!opts.on?.[key]);
  service.getSetting = jest
    .fn()
    .mockImplementation(
      async (_c: string, key: string) => opts.settings?.[key] ?? null,
    );
  return service;
}

describe('pluginForStore', () => {
  it('is off everywhere while the plugin is off for the company', async () => {
    const service = makeService({
      on: { reviews: false },
      settings: { 'plugins.reviews.stores': { [SHOP_A]: { enabled: true } } },
    });
    expect(await service.isPluginOnForStore(COMPANY, 'reviews', SHOP_A)).toBe(
      false,
    );
  });

  it('is on at a store with no choice saved, so a new shop has it too', async () => {
    const service = makeService({ on: { reviews: true } });
    expect(await service.isPluginOnForStore(COMPANY, 'reviews', SHOP_A)).toBe(
      true,
    );
  });

  it('is off only at the store switched off', async () => {
    const service = makeService({
      on: { reviews: true },
      settings: { 'plugins.reviews.stores': { [SHOP_B]: { enabled: false } } },
    });
    expect(await service.isPluginOnForStore(COMPANY, 'reviews', SHOP_A)).toBe(
      true,
    );
    expect(await service.isPluginOnForStore(COMPANY, 'reviews', SHOP_B)).toBe(
      false,
    );
  });

  it("gives Bought by each store's own minimum", async () => {
    const service = makeService({
      on: { bought_by: true },
      settings: {
        'plugins.bought_by.stores': {
          [SHOP_A]: { minimum: 50 },
          [SHOP_B]: { enabled: true },
        },
      },
    });
    expect(await service.pluginForStore(COMPANY, 'bought_by', SHOP_A)).toEqual({
      enabled: true,
      minimum: 50,
    });
    expect(await service.pluginForStore(COMPANY, 'bought_by', SHOP_B)).toEqual({
      enabled: true,
      minimum: 10,
    });
  });

  it('falls back to the company-wide minimum a store has not replaced', async () => {
    const service = makeService({
      on: { bought_by: true },
      settings: { 'bought_by.min_buyers': 25 },
    });
    expect(await service.pluginForStore(COMPANY, 'bought_by', SHOP_A)).toEqual({
      enabled: true,
      minimum: 25,
    });
  });

  it('ignores a stored minimum that is not one of the options', async () => {
    const service = makeService({
      on: { bought_by: true },
      settings: { 'plugins.bought_by.stores': { [SHOP_A]: { minimum: 7 } } },
    });
    expect(
      (await service.pluginForStore(COMPANY, 'bought_by', SHOP_A)).minimum,
    ).toBe(10);
  });

  it('has no minimum for a plugin without one', async () => {
    const service = makeService({ on: { reviews: true } });
    expect(
      (await service.pluginForStore(COMPANY, 'reviews', SHOP_A)).minimum,
    ).toBeNull();
  });
});

describe('setPluginStore', () => {
  it('refuses a plugin that is the same for every store', async () => {
    const service = makeService({});
    await expect(
      service.setPluginStore(COMPANY, 'invoicing', SHOP_A, { enabled: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a minimum that is not one of the options', async () => {
    const service = makeService({});
    await expect(
      service.setPluginStore(COMPANY, 'bought_by', SHOP_A, { minimum: 30 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a minimum for a plugin without one', async () => {
    const service = makeService({});
    await expect(
      service.setPluginStore(COMPANY, 'reviews', SHOP_A, { minimum: 10 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
