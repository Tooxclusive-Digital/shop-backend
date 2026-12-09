import {
  EmailSenderService,
  sendAsStore,
} from '../services/email-sender.service';
import {
  orderPaymentConfirmedHtml,
  orderPaymentConfirmedSubject,
} from '../templates/order-payment-confirmed.html';
import { goodsHandedOver } from '../services/order-payment-confirmed.service';

/**
 * Stores send from salescenta.com under their own name. A store whose
 * domain is verified for sending in our Resend account sends as itself.
 */
describe('EmailSenderService.resolveFrom', () => {
  const withPrimaryDomain = (
    domain: string | null,
    verified: string[] = ['emiliaduncan.co.uk'],
  ) =>
    new EmailSenderService(
      {
        getStoreDomains: jest.fn(async () =>
          domain ? [{ domain, isPrimary: true, deletedAt: null }] : [],
        ),
      } as any,
      { isVerified: jest.fn(async (h: string) => verified.includes(h)) } as any,
    );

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

  it('sends as any store domain Resend has verified', async () => {
    const res = await withPrimaryDomain('lsahome.co', [
      'lsahome.co',
    ]).resolveFrom('co-1', 'store-1', 'orders', 'LSA Home');

    expect(res).toEqual({
      from: '"LSA Home" <orders@lsahome.co>',
      isCustomDomain: true,
      fallback: '"LSA Home" <orders@salescenta.com>',
    });
  });

  it('keeps an unverified store domain off the From', async () => {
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

  it('thanks a customer who already has the goods', () => {
    const html = orderPaymentConfirmedHtml({
      ...base,
      customerName: 'Ms Jumoke',
      handedOver: true,
    });

    expect(html).toContain('Thank you for your order');
    expect(html).toContain(
      'Hi Ms Jumoke, thank you for your order from LSA Home. We hope you enjoy it.',
    );
    expect(html).not.toContain('getting it ready');
    expect(html).not.toContain('Payment received');
  });

  it('still says the order is being got ready when it is', () => {
    const html = orderPaymentConfirmedHtml({
      ...base,
      customerName: 'Ms Jumoke',
    });

    expect(html).toContain('getting it ready');
  });

  it('works without a name', () => {
    const html = orderPaymentConfirmedHtml({ ...base, handedOver: true });

    expect(html).toContain('Thank you for your order from LSA Home.');
  });
});

describe('orderPaymentConfirmedSubject', () => {
  it("carries the customer's name", () => {
    expect(
      orderPaymentConfirmedSubject({
        customerName: ' Ms Jumoke ',
        storeName: 'LSA Home',
      }),
    ).toBe('Thank you for your order, Ms Jumoke');
  });

  it('falls back to the store, then to neither', () => {
    expect(orderPaymentConfirmedSubject({ storeName: 'LSA Home' })).toBe(
      'Thank you for your order from LSA Home',
    );
    expect(orderPaymentConfirmedSubject({})).toBe('Thank you for your order');
  });
});

describe('goodsHandedOver', () => {
  const till = {
    status: 'paid',
    channel: 'pos',
    fulfillmentModel: 'stock_first',
    deliveryMethod: 'in_store',
  };

  it('is true for a till sale, before the till marks it fulfilled', () => {
    expect(goodsHandedOver(till)).toBe(true);
  });

  it('is true once any order is finished', () => {
    expect(
      goodsHandedOver({ ...till, channel: 'online', status: 'fulfilled' }),
    ).toBe(true);
  });

  it('is false while a till order waits for dispatch', () => {
    expect(
      goodsHandedOver({ ...till, fulfillmentModel: 'payment_first' }),
    ).toBe(false);
  });

  it('is false for a till sale being delivered', () => {
    expect(goodsHandedOver({ ...till, deliveryMethod: 'shipping' })).toBe(
      false,
    );
  });

  it('is false for an online order still to ship', () => {
    expect(
      goodsHandedOver({
        ...till,
        channel: 'online',
        deliveryMethod: 'shipping',
      }),
    ).toBe(false);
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
