import { GoogleIapService } from '../google-iap.service';

/**
 * Acknowledgement is what stops Google auto-refunding a subscription after
 * 3 days, and failures are swallowed by design — so the one thing that has
 * to be right is what gets sent. Play names a subscription by its product
 * ID; base plan IDs ("monthly") repeat across tiers.
 */
describe('GoogleIapService.acknowledgePurchase', () => {
  const acknowledge = jest.fn();

  const build = () => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'GOOGLE_PLAY_PACKAGE_NAME' ? 'com.app' : undefined,
      ),
    };
    const svc = new GoogleIapService(config as any, {} as any);
    // Skip real service-account auth: the cached client is used as-is.
    (svc as any).clientCache = {
      purchases: { subscriptions: { acknowledge } },
    };
    return svc;
  };

  beforeEach(() => acknowledge.mockReset());

  it('acknowledges against the product ID', async () => {
    acknowledge.mockResolvedValue({});
    await build().acknowledgePurchase('token-1', 'com.app.sub.growth');

    expect(acknowledge).toHaveBeenCalledWith({
      packageName: 'com.app',
      subscriptionId: 'com.app.sub.growth',
      token: 'token-1',
    });
  });

  it('logs rather than throws when Google rejects it', async () => {
    acknowledge.mockRejectedValue(new Error('400 Bad Request'));
    const svc = build();
    const warn = jest
      .spyOn((svc as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await expect(
      svc.acknowledgePurchase('token-1', 'com.app.sub.growth'),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('com.app.sub.growth'),
    );
  });
});
