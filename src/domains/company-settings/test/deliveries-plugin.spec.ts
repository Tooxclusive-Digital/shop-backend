/// <reference types="jest" />
import { BadRequestException, ConflictException } from '@nestjs/common';
import { CompanySettingsService } from '../company-settings.service';
import { PLUGIN_REGISTRY, pluginsForClient } from '../plugins.registry';
import { DeliveriesService } from 'src/domains/commerce/deliveries/deliveries.service';

/**
 * Deliveries is a plugin (docs/deliveries/tracking.md): turned on per
 * store, only on plans with Deliveries, and kept on while deliveries are
 * still open.
 */

const COMPANY = 'company-1';
const SHOP = 'store-a';

/** A drizzle chain whose execute() resolves to `rows`. */
const chain = (rows: unknown[]) => {
  const q: any = {};
  for (const m of ['select', 'from', 'where', 'limit', 'innerJoin']) {
    q[m] = jest.fn(() => q);
  }
  q.execute = jest.fn().mockResolvedValue(rows);
  return q;
};

describe('Deliveries plugin', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is per store and needs the deliveries plan feature', () => {
    const def = PLUGIN_REGISTRY.deliveries;
    expect(def.perStore).toBe(true);
    expect(def.planFeature).toBe('deliveries');
    expect(def.default).toBe(false);
  });

  it("isn't sent to the app, which has no Deliveries screens", () => {
    const rows = [{ key: 'deliveries' as const }, { key: 'loyalty' as const }];
    expect(pluginsForClient(rows, 'okhttp/4.9.2').map((r) => r.key)).toEqual([
      'loyalty',
    ]);
    expect(
      pluginsForClient(rows, 'Mozilla/5.0 (Macintosh)').map((r) => r.key),
    ).toEqual(['deliveries', 'loyalty']);
  });

  it('says how many deliveries are open', () => {
    expect(PLUGIN_REGISTRY.deliveries.inUseReason(1)).toBe(
      '1 delivery is still open. Mark it delivered or cancel it first.',
    );
    expect(PLUGIN_REGISTRY.deliveries.inUseReason(3)).toBe(
      '3 deliveries are still open. Mark them delivered or cancel them first.',
    );
  });

  describe('activating', () => {
    const service = (planAllows: boolean) => {
      const s = Object.create(
        CompanySettingsService.prototype,
      ) as CompanySettingsService;
      (s as any).planAllowsPlugin = jest.fn().mockResolvedValue(planAllows);
      (s as any).getAddonPlugins = jest.fn().mockResolvedValue(new Set());
      s.setSetting = jest.fn().mockResolvedValue(undefined);
      return s;
    };

    it('is refused below the plan, naming the plan', async () => {
      const s = service(false);
      await expect(s.setPlugin(COMPANY, 'deliveries', true)).rejects.toThrow(
        new BadRequestException('Deliveries needs the Growth plan or higher.'),
      );
      expect(s.setSetting).not.toHaveBeenCalled();
    });

    it('works on a plan with Deliveries', async () => {
      const s = service(true);
      await s.setPlugin(COMPANY, 'deliveries', true);
      expect(s.setSetting).toHaveBeenCalledWith(
        COMPANY,
        'plugins.deliveries',
        true,
      );
    });
  });

  describe('switching a store off', () => {
    const service = (open: number) => {
      const s = Object.create(
        CompanySettingsService.prototype,
      ) as CompanySettingsService;
      const db = chain([{ id: SHOP }]);
      db.insert = jest.fn(() => {
        throw new Error('should not save');
      });
      (s as any).db = db;
      jest
        .spyOn(PLUGIN_REGISTRY.deliveries, 'countInUseAtStore')
        .mockResolvedValue(open);
      return s;
    };

    it('is refused while that store has open deliveries', async () => {
      const s = service(2);
      await expect(
        s.setPluginStore(COMPANY, 'deliveries', SHOP, { enabled: false }),
      ).rejects.toThrow(
        new ConflictException(
          '2 deliveries are still open. Mark them delivered or cancel them first.',
        ),
      );
    });
  });
});

describe('DeliveriesService and the plugin', () => {
  const build = (opts: { plan: boolean; onAtStore: boolean }) => {
    const settings = {
      isPluginOnForStore: jest.fn().mockResolvedValue(opts.onAtStore),
    };
    const db = chain([{ storeId: SHOP }]);
    const service = new DeliveriesService(
      db as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      settings as any,
    );
    (service as any).planAllows = jest.fn().mockResolvedValue(opts.plan);
    return { service, settings };
  };

  it("delivers only where the plan has it and the store hasn't switched it off", async () => {
    const on = build({ plan: true, onAtStore: true });
    await expect((on.service as any).deliversAt(COMPANY, SHOP)).resolves.toBe(
      true,
    );
    expect(on.settings.isPluginOnForStore).toHaveBeenCalledWith(
      COMPANY,
      'deliveries',
      SHOP,
    );

    const off = build({ plan: true, onAtStore: false });
    await expect((off.service as any).deliversAt(COMPANY, SHOP)).resolves.toBe(
      false,
    );
  });

  it("doesn't ask about the plugin below the plan", async () => {
    const { service, settings } = build({ plan: false, onAtStore: true });
    await expect((service as any).deliversAt(COMPANY, SHOP)).resolves.toBe(
      false,
    );
    expect(settings.isPluginOnForStore).not.toHaveBeenCalled();
  });

  it('refuses to start a delivery at a store with Deliveries off, saying where to turn it on', async () => {
    const { service } = build({ plan: true, onAtStore: false });
    const sync = jest.spyOn(service, 'syncForOrder');
    await expect(
      service.start({ id: 'user-1', companyId: COMPANY }, 'order-1'),
    ).rejects.toThrow(
      new BadRequestException(
        'Deliveries is off for this store. Turn it on in Plugins › Deliveries.',
      ),
    );
    expect(sync).not.toHaveBeenCalled();
  });
});
