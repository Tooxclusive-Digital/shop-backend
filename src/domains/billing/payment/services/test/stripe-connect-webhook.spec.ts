import Stripe = require('stripe');
import { StripeService } from '../stripe.service';

const SECRET = 'whsec_test_secret_for_signature_verification';

describe('constructConnectWebhookEvent', () => {
  const svc = new StripeService(
    null as never,
    null as never,
    null as never,
    null as never,
  );

  const payload = JSON.stringify({
    id: 'evt_test',
    type: 'account.updated',
    data: { object: { id: 'acct_test' } },
  });

  beforeEach(() => {
    process.env.STRIPE_PLATFORM_SECRET_KEY = 'sk_test_dummy';
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = SECRET;
  });

  it('accepts a correctly signed event', () => {
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    const event = svc.constructConnectWebhookEvent(
      Buffer.from(payload),
      header,
    );

    expect(event.type).toBe('account.updated');
    expect(event.id).toBe('evt_test');
  });

  it('rejects a forged signature', () => {
    expect(() =>
      svc.constructConnectWebhookEvent(Buffer.from(payload), 't=1,v1=deadbeef'),
    ).toThrow();
  });

  it('rejects a body that was tampered with after signing', () => {
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    const tampered = payload.replace('acct_test', 'acct_attacker');

    expect(() =>
      svc.constructConnectWebhookEvent(Buffer.from(tampered), header),
    ).toThrow();
  });

  it('rejects when the signing secret is not configured', () => {
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;

    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    expect(() =>
      svc.constructConnectWebhookEvent(Buffer.from(payload), header),
    ).toThrow(/webhook secret is not configured/i);
  });
});
