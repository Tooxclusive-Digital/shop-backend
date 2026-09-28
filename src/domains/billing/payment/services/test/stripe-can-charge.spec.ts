import { stripeCanCharge } from '../stripe-connect.service';

describe('stripeCanCharge', () => {
  it('is false with no connected account', () => {
    expect(stripeCanCharge(null)).toBe(false);
    expect(stripeCanCharge({})).toBe(false);
    // A row left over from the old API-key setup.
    expect(
      stripeCanCharge({ publishableKey: 'pk', secretKey: 'sk' } as any),
    ).toBe(false);
  });

  it('is false while Stripe is still restricting charges', () => {
    expect(
      stripeCanCharge({ accountId: 'acct_1', chargesEnabled: false }),
    ).toBe(false);
  });

  it('is true once the account can take charges', () => {
    expect(stripeCanCharge({ accountId: 'acct_1', chargesEnabled: true })).toBe(
      true,
    );
  });
});
