import { BadRequestException } from '@nestjs/common';
import { StripeConnectService } from '../stripe-connect.service';

// Minimal mock of the Drizzle chain StripeConnectService actually calls:
// this.db.select().from().where().limit().execute() — findStripeRow (via
// getConfig) and the store lookup in createOnboardingLink both go through
// this same shape, so one mock covers both.
function makeMockDb(storeRow: { defaultCurrency: string } | undefined) {
  let callCount = 0;
  const chain = {
    select: jest.fn().mockReturnThis(),
    from: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    execute: jest.fn().mockImplementation(() => {
      callCount += 1;
      // First call is getConfig's findStripeRow (payment_methods row) —
      // no existing Stripe connection for any of these tests. Second call
      // is the store lookup createOnboardingLink makes for real, which is
      // the one that matters here.
      if (callCount === 1) return Promise.resolve([]);
      return Promise.resolve(storeRow ? [storeRow] : []);
    }),
  };
  return chain;
}

describe('StripeConnectService — NGN currency gate', () => {
  const urls = {
    returnUrl: 'https://example.com/return',
    refreshUrl: 'https://example.com/refresh',
  };

  beforeEach(() => {
    // Deliberately NOT set — see the "never reaches Stripe" test below,
    // which relies on this being unset to prove the currency gate runs
    // before platformClient() would otherwise throw its own, different
    // "not configured" error.
    delete process.env.STRIPE_PLATFORM_SECRET_KEY;
  });

  it('rejects an NGN store before ever constructing a Stripe client', async () => {
    const db = makeMockDb({ defaultCurrency: 'NGN' });
    const svc = new StripeConnectService(db as never);

    await expect(
      svc.createOnboardingLink('company-1', 'store-1', urls),
    ).rejects.toThrow(BadRequestException);

    await expect(
      svc.createOnboardingLink('company-1', 'store-1', urls),
    ).rejects.toThrow(/not yet available for stores priced in NGN/i);

    // If platformClient() had been reached, this would instead be
    // "Stripe Connect is not configured on this server" (a different
    // message, from getPlatformSecretKey) — the currency-gate message
    // asserted above is proof the gate short-circuited first.
  });

  it('lets a non-NGN store past the gate (fails later, on the real Stripe call, for an unrelated reason)', async () => {
    const db = makeMockDb({ defaultCurrency: 'USD' });
    const svc = new StripeConnectService(db as never);

    await expect(
      svc.createOnboardingLink('company-1', 'store-1', urls),
    ).rejects.toThrow(/Stripe Connect is not configured on this server/i);

    // Confirms the opposite of the NGN case: this store got far enough to
    // hit platformClient(), which is exactly where it should fail in this
    // test environment (no Stripe key configured) — not blocked by the
    // currency gate.
  });

  it('treats a store with no row found the same as non-NGN (fails at Stripe, not the gate)', async () => {
    const db = makeMockDb(undefined);
    const svc = new StripeConnectService(db as never);

    await expect(
      svc.createOnboardingLink('company-1', 'store-1', urls),
    ).rejects.toThrow(/Stripe Connect is not configured on this server/i);
  });
});
