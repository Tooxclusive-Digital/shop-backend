import { StripeConnectService } from '../stripe-connect.service';

describe('StripeConnectService.applyAccount', () => {
  // A v2 Account as syncStatus retrieves it (configuration.merchant and
  // requirements included). card_payments' status is what gates charges.
  const account = (cardPayments: 'active' | 'pending') =>
    ({
      id: 'acct_1',
      identity: { country: 'us' },
      defaults: { currency: 'usd' },
      requirements: { entries: [] },
      configuration: {
        merchant: {
          capabilities: {
            card_payments: { status: cardPayments },
            stripe_balance: { payouts: { status: cardPayments } },
          },
        },
      },
    }) as any;

  function setup() {
    const svc = new StripeConnectService(null as never);
    const writeConfig = jest
      .spyOn(svc as any, 'writeConfig')
      .mockResolvedValue({});
    return { svc, writeConfig };
  }

  it('switches Stripe on once the account can take charges', async () => {
    const { svc, writeConfig } = setup();

    const status = await svc.applyAccount('co', 'store', account('active'));

    expect(status.readyForCheckout).toBe(true);
    expect(writeConfig).toHaveBeenCalledWith(
      'co',
      'store',
      expect.objectContaining({ accountId: 'acct_1', chargesEnabled: true }),
      { status: 'connected', isEnabled: true },
    );
  });

  it('leaves the switch alone while Stripe is still reviewing', async () => {
    const { svc, writeConfig } = setup();

    await svc.applyAccount('co', 'store', account('pending'));

    expect(writeConfig).toHaveBeenCalledWith(
      'co',
      'store',
      expect.objectContaining({ chargesEnabled: false }),
      { status: 'pending' },
    );
  });
});
