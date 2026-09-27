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

describe('parseConnectThinEvent', () => {
  const svc = new StripeService(
    null as never,
    null as never,
    null as never,
    null as never,
  );

  // A thin event's payload shape is genuinely different from v1's fat
  // event — no data.object, just a pointer to fetch later — but the
  // signing scheme itself (timestamped HMAC, Stripe-Signature header) is
  // the same, so generateTestHeaderString works for both.
  const payload = JSON.stringify({
    id: 'evt_thin_test',
    type: 'v2.core.account[requirements].updated',
    related_object: {
      id: 'acct_test',
      type: 'v2.core.account',
      url: '/v2/core/accounts/acct_test',
    },
  });

  beforeEach(() => {
    process.env.STRIPE_PLATFORM_SECRET_KEY = 'sk_test_dummy';
    process.env.STRIPE_CONNECT_THIN_EVENT_SECRET = SECRET;
  });

  it('accepts a correctly signed thin event', () => {
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    const notification = svc.parseConnectThinEvent(
      Buffer.from(payload),
      header,
    );

    expect(notification.type).toBe(
      'v2.core.account[requirements].updated',
    );
    expect(notification.id).toBe('evt_thin_test');
  });

  it('rejects a forged signature', () => {
    expect(() =>
      svc.parseConnectThinEvent(Buffer.from(payload), 't=1,v1=deadbeef'),
    ).toThrow();
  });

  it('rejects a body that was tampered with after signing', () => {
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    const tampered = payload.replace('acct_test', 'acct_attacker');

    expect(() =>
      svc.parseConnectThinEvent(Buffer.from(tampered), header),
    ).toThrow();
  });

  it('rejects when the thin-event signing secret is not configured', () => {
    delete process.env.STRIPE_CONNECT_THIN_EVENT_SECRET;

    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });

    expect(() =>
      svc.parseConnectThinEvent(Buffer.from(payload), header),
    ).toThrow(/thin-event secret is not configured/i);
  });

  // The two secrets are genuinely separate — signing with the classic
  // Connect webhook secret must not verify against the thin-event path,
  // catching a real misconfiguration (e.g. both env vars accidentally set
  // to the same value, or the wrong endpoint's secret pasted into the
  // wrong var) rather than the two silently accepting each other's events.
  it('rejects a thin event signed with the classic webhook secret', () => {
    process.env.STRIPE_CONNECT_THIN_EVENT_SECRET = 'whsec_thin_only';

    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET, // signed with the *other* secret
    });

    expect(() =>
      svc.parseConnectThinEvent(Buffer.from(payload), header),
    ).toThrow();
  });
});
