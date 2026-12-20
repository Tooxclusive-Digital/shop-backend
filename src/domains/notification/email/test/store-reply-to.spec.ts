import { storeReplyTo } from '../store-reply-to';
import { EmailBrandingService } from '../services/email-branding.service';
import { AbandonedCartNotificationService } from '../services/abandoned-cart-notification.service';
import { plainNewsletterLook } from '../templates/abandoned-cart.html';

/**
 * A customer replying to a store's mail reaches the store: the store's
 * email, else the company's billing email, else no Reply-To at all.
 */
describe('storeReplyTo', () => {
  const dbReturning = (rows: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'from', 'innerJoin', 'where', 'limit']) {
      c[m] = jest.fn(() => c);
    }
    c.execute = jest.fn(async () => rows);
    return c as any;
  };

  it("uses the store's own email", async () => {
    const db = dbReturning([
      { storeEmail: ' info@lsahome.co ', billingEmail: 'accounts@lsa.ng' },
    ]);
    await expect(storeReplyTo(db, 'store-1')).resolves.toBe('info@lsahome.co');
  });

  it("falls back to the company's billing email", async () => {
    const db = dbReturning([
      { storeEmail: null, billingEmail: 'accounts@lsa.ng' },
    ]);
    await expect(storeReplyTo(db, 'store-1')).resolves.toBe('accounts@lsa.ng');
  });

  it('skips a store email that is not an address', async () => {
    const db = dbReturning([
      { storeEmail: 'info at lsahome', billingEmail: 'accounts@lsa.ng' },
    ]);
    await expect(storeReplyTo(db, 'store-1')).resolves.toBe('accounts@lsa.ng');
  });

  it('leaves Reply-To off when neither is set', async () => {
    const db = dbReturning([{ storeEmail: '', billingEmail: null }]);
    await expect(storeReplyTo(db, 'store-1')).resolves.toBeUndefined();
  });

  it("doesn't look anything up without a store", async () => {
    const db = dbReturning([]);
    await expect(storeReplyTo(db, null)).resolves.toBeUndefined();
    expect(db.select).not.toHaveBeenCalled();
  });

  it('an abandoned-cart email carries it as Reply-To', async () => {
    const send = jest.fn(async () => ({ data: { id: 'msg-1' } }));
    const branding = {
      newsletterFor: jest.fn(async () => plainNewsletterLook('LSA Home')),
      replyToFor: jest.fn(async () => 'info@lsahome.co'),
    } as unknown as EmailBrandingService;
    const svc = new AbandonedCartNotificationService(
      { client: { emails: { send } } } as any,
      branding,
      { getPrimaryStoreUrl: jest.fn(async () => ({ url: null })) } as any,
      {
        resolveFrom: jest.fn(async () => ({
          from: '"LSA Home" <hello@salescenta.com>',
          isCustomDomain: false,
          fallback: '"LSA Home" <hello@salescenta.com>',
        })),
      } as any,
    );

    await svc.sendRecoveryEmail({
      to: 'shopper@example.com',
      storeId: 'store-1',
      storeName: 'LSA Home',
      cartTotal: '45000',
      currency: 'NGN',
      items: [],
      recoveryUrl: 'https://example.com/cart',
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ replyTo: 'info@lsahome.co' }),
    );
  });
});
