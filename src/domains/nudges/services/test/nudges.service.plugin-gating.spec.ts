import { NudgesService } from '../nudges.service';

/**
 * A plan feature says the company COULD use something; the plugin says
 * whether they actually turned it on. Before this, generateForStore only
 * checked the plan tier — a merchant who explicitly switched invoicing or
 * abandoned-cart recovery off in Plugins could still be nudged toward the
 * thing they just turned off, which defeats the entire point of plugins
 * (showing a merchant only what they opted into).
 *
 * These tests exercise generateForStore's entitlement gate directly rather
 * than standing up a full NestJS module: db/inventory/analytics are never
 * reached when every detector is stubbed to find nothing, so the service
 * is built by hand (same pattern as plugins.service.spec.ts) with only the
 * two things this behavior depends on — the subscription and the plugin
 * state — actually mocked.
 */

const COMPANY = 'company-1';
const STORE = {
  id: 'store-1',
  companyId: COMPANY,
  name: 'Test Store',
  currency: 'NGN',
};

function makeService(opts: {
  planName?: string;
  status?: string;
  plugins?: Record<string, boolean>;
}) {
  const service = Object.create(NudgesService.prototype) as NudgesService;

  (
    service as unknown as {
      subscriptions: { getWithPlan: jest.Mock };
    }
  ).subscriptions = {
    getWithPlan: jest.fn().mockResolvedValue({
      status: opts.status ?? 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      trialEndsAt: null,
      plan: { name: opts.planName ?? 'Starter' },
    }),
  };

  (
    service as unknown as {
      companySettings: { isPluginEnabled: jest.Mock };
    }
  ).companySettings = {
    isPluginEnabled: jest
      .fn()
      .mockImplementation(
        async (_companyId: string, key: string) => opts.plugins?.[key] ?? true,
      ),
  };

  // Every detector stubbed to "nothing found" — what's under test is
  // whether it gets CALLED at all, not what it returns.
  const detectAbandonedCartValue = jest.fn().mockResolvedValue(null);
  const detectLowStockTopSeller = jest.fn().mockResolvedValue(null);
  const detectDispatchBacklog = jest.fn().mockResolvedValue(null);
  const detectInvoiceOverdue = jest.fn().mockResolvedValue(null);

  Object.assign(service, {
    detectAbandonedCartValue,
    detectLowStockTopSeller,
    detectDispatchBacklog,
    detectInvoiceOverdue,
  });

  return {
    service,
    detectAbandonedCartValue,
    detectLowStockTopSeller,
    detectDispatchBacklog,
    detectInvoiceOverdue,
  };
}

describe('NudgesService.generateForStore — plugin gating', () => {
  it('skips abandoned_cart_value when the abandoned_carts plugin is off', async () => {
    const { service, detectAbandonedCartValue } = makeService({
      plugins: { abandoned_carts: false },
    });

    await service.generateForStore(STORE);

    expect(detectAbandonedCartValue).not.toHaveBeenCalled();
  });

  it('skips invoice_overdue when the invoicing plugin is off', async () => {
    const { service, detectInvoiceOverdue } = makeService({
      plugins: { invoicing: false },
    });

    await service.generateForStore(STORE);

    expect(detectInvoiceOverdue).not.toHaveBeenCalled();
  });

  it('runs both plugin-gated detectors once their plugins are on', async () => {
    const { service, detectAbandonedCartValue, detectInvoiceOverdue } =
      makeService({
        plugins: { abandoned_carts: true, invoicing: true },
      });

    await service.generateForStore(STORE);

    expect(detectAbandonedCartValue).toHaveBeenCalled();
    expect(detectInvoiceOverdue).toHaveBeenCalled();
  });

  it('never asks about a plugin for a type that has none (low_stock_top_seller)', async () => {
    const { service, detectLowStockTopSeller } = makeService({});
    const isPluginEnabled = (
      service as unknown as { companySettings: { isPluginEnabled: jest.Mock } }
    ).companySettings.isPluginEnabled;

    await service.generateForStore(STORE);

    expect(detectLowStockTopSeller).toHaveBeenCalled();
    expect(isPluginEnabled).not.toHaveBeenCalledWith(
      COMPANY,
      expect.stringMatching(/low_stock/),
    );
  });

  it('does not read plugin state when the plan feature already fails the company', async () => {
    // Free plan doesn't include invoicing (Starter+), so the plugin
    // check should be skipped entirely rather than making a needless
    // company_settings read for a company that already fails the
    // cheaper, already-cached plan check.
    const { service } = makeService({ planName: 'Free' });
    const isPluginEnabled = (
      service as unknown as { companySettings: { isPluginEnabled: jest.Mock } }
    ).companySettings.isPluginEnabled;

    await service.generateForStore(STORE);

    expect(isPluginEnabled).not.toHaveBeenCalled();
  });
});
