import { EmailSenderService } from '../services/email-sender.service';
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
