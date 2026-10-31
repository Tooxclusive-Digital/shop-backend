import {
  EmailSenderService,
  sendAsStore,
} from '../services/email-sender.service';
import { orderPaymentConfirmedHtml } from '../templates/order-payment-confirmed.html';

/**
 * Stores send from salescenta.com under their own name. Only a domain
 * verified in our Resend account (Emilia's) sends as the store itself.
 */
describe('EmailSenderService.resolveFrom', () => {
  const withPrimaryDomain = (domain: string | null) =>
    new EmailSenderService({
      getStoreDomains: jest.fn(async () =>
        domain ? [{ domain, isPrimary: true, deletedAt: null }] : [],
      ),
    } as any);

  it("sends as Emilia's verified domain, with ours to retry on", async () => {
    const res = await withPrimaryDomain(
      'https://www.emiliaduncan.co.uk/',
    ).resolveFrom('co-1', 'store-1', 'booking', 'Emilia Duncan Studio');

    expect(res).toEqual({
      from: '"Emilia Duncan Studio" <booking@emiliaduncan.co.uk>',
      isCustomDomain: true,
      fallback: '"Emilia Duncan Studio" <booking@salescenta.com>',
    });
  });

  it("keeps any other store's own domain off the From", async () => {
    const res = await withPrimaryDomain('lsahome.co').resolveFrom(
      'co-1',
      'store-1',
      'booking',
      'LSA Home',
    );

    expect(res.from).toBe('"LSA Home" <booking@salescenta.com>');
    expect(res.isCustomDomain).toBe(false);
  });

  it('uses ours for a store on a salescenta.com address', async () => {
    const res = await withPrimaryDomain('lsahome.salescenta.com').resolveFrom(
      'co-1',
      'store-1',
      'booking',
      'LSA Home',
    );

    expect(res.from).toBe('"LSA Home" <booking@salescenta.com>');
  });
});

describe('payment received email', () => {
  const base = {
    orderNumber: 'ORD-000001',
    amount: 45000,
    currency: 'NGN',
    method: 'bank_transfer' as const,
    paidAt: '2026-10-31T12:00:00Z',
    storeName: 'LSA Home',
  };

  it("links to the order on the store's site", () => {
    const html = orderPaymentConfirmedHtml({
      ...base,
      orderUrl: 'https://lsahome.salescenta.com/order/o-1',
    });
    expect(html).toContain('View your order');
    expect(html).toContain('https://lsahome.salescenta.com/order/o-1');
  });

  it('leaves the button out when the store has no site address', () => {
    const html = orderPaymentConfirmedHtml({ ...base, orderUrl: null });
    expect(html).not.toContain('View your order');
  });
});

describe('sendAsStore', () => {
  const emilia = {
    from: '"Emilia" <hello@emiliaduncan.co.uk>',
    isCustomDomain: true,
    fallback: '"Emilia" <hello@salescenta.com>',
  };
  const ours = {
    from: '"LSA Home" <hello@salescenta.com>',
    isCustomDomain: false,
    fallback: '"LSA Home" <hello@salescenta.com>',
  };
  const payload = { to: 'guest@example.com', subject: 'Hi', html: '<p>Hi</p>' };
  const resendWith = (...answers: unknown[]) => {
    const send = jest.fn();
    for (const a of answers) {
      if (a instanceof Error) send.mockRejectedValueOnce(a);
      else send.mockResolvedValueOnce(a);
    }
    return { resend: { emails: { send } } as any, send };
  };

  it("retries on ours when Resend refuses the store's domain", async () => {
    const { resend, send } = resendWith(
      { error: { message: 'domain not verified' } },
      { data: { id: 'msg-2' } },
    );

    const res = await sendAsStore(resend, emilia, payload);

    expect(send.mock.calls.map((c) => c[0].from)).toEqual([
      emilia.from,
      emilia.fallback,
    ]);
    expect(res).toEqual({ data: { id: 'msg-2' } });
  });

  it('retries on ours when the send throws', async () => {
    const { resend, send } = resendWith(new Error('network'), {
      data: { id: 'msg-3' },
    });

    await sendAsStore(resend, emilia, payload);

    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: emilia.fallback }),
    );
  });

  it('sends once from ours, and returns what Resend said', async () => {
    const { resend, send } = resendWith({ error: { message: 'rate limit' } });

    const res = await sendAsStore(resend, ours, payload);

    expect(send).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ error: { message: 'rate limit' } });
  });
});
