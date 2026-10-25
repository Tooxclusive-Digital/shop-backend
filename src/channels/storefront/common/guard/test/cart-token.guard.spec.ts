import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { CartTokenGuard } from '../cart-token.guard';

/**
 * CartTokenGuard authorises guest cart access. It is the only thing standing
 * between an anonymous shopper and someone else's cart, and it is the most
 * branch-heavy guard in the codebase (token-only / checkout / cartId flows,
 * each with an access-token and refresh-token path).
 *
 * NOTE: an identical copy of this guard exists at
 * src/domains/commerce/cart/guard/cart-token.guard.ts but is not wired to any
 * controller — only this storefront copy is used.
 */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

const HOUR = 60 * 60 * 1000;

const cart = (over: any = {}) => ({
  id: 'cart-1',
  status: 'active',
  guestToken: 'access-token',
  expiresAt: new Date(Date.now() + HOUR),
  ...over,
});

const req = (over: any = {}) => ({
  companyId: 'company-a',
  headers: {},
  params: {},
  ...over,
});

describe('CartTokenGuard', () => {
  let cartService: {
    getCartByGuestTokenOrThrow: jest.Mock;
    getCartByIdOnlyOrThrow: jest.Mock;
    refreshCartAccessToken: jest.Mock;
    resumeIfAbandoned: jest.Mock;
  };
  let checkoutService: { getCheckout: jest.Mock };

  const build = () => {
    cartService = {
      getCartByGuestTokenOrThrow: jest.fn(),
      getCartByIdOnlyOrThrow: jest.fn(),
      refreshCartAccessToken: jest.fn(),
      resumeIfAbandoned: jest.fn(async (_companyId: string, c: any) =>
        c.status === 'abandoned' ? { ...c, status: 'active' } : c,
      ),
    };
    checkoutService = { getCheckout: jest.fn() };
    return new CartTokenGuard(cartService as any, checkoutService as any);
  };

  describe('preconditions', () => {
    it('rejects when no tenant context was established upstream', async () => {
      const guard = build();
      await expect(
        guard.canActivate(
          makeCtx(
            req({ companyId: undefined, headers: { 'x-cart-token': 'a' } }),
          ),
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects when neither an access nor a refresh token is present', async () => {
      const guard = build();
      await expect(guard.canActivate(makeCtx(req()))).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('token-only flow (no cartId, no checkoutId)', () => {
    it('resolves the cart from the access token, scoped by company', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(cart());

      const r: any = req({ headers: { 'x-cart-token': 'access-token' } });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);

      expect(cartService.getCartByGuestTokenOrThrow).toHaveBeenCalledWith(
        'company-a',
        'access-token',
      );
      expect(r.cart).toMatchObject({ id: 'cart-1' });
      expect(r.cartTokenRotated).toBe(false);
    });

    it('rejects a refresh-token-only request it cannot resolve a cart from', async () => {
      const guard = build();
      await expect(
        guard.canActivate(
          makeCtx(req({ headers: { 'x-cart-refresh-token': 'refresh' } })),
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects a cart that is no longer active', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(
        cart({ status: 'converted' }),
      );

      await expect(
        guard.canActivate(
          makeCtx(req({ headers: { 'x-cart-token': 'access-token' } })),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rotates the token when the access token has expired', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(
        cart({ expiresAt: new Date(Date.now() - HOUR) }),
      );
      cartService.refreshCartAccessToken.mockResolvedValue({
        cart: cart({ id: 'cart-1' }),
        accessToken: 'rotated-token',
      });

      const r: any = req({
        headers: {
          'x-cart-token': 'access-token',
          'x-cart-refresh-token': 'refresh',
        },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(r.cartToken).toBe('rotated-token');
      expect(r.cartTokenRotated).toBe(true);
    });

    it('rejects an expired access token with no refresh token to recover with', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(
        cart({ expiresAt: new Date(Date.now() - HOUR) }),
      );

      await expect(
        guard.canActivate(
          makeCtx(req({ headers: { 'x-cart-token': 'access-token' } })),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('cartId flow', () => {
    it('allows when the access token matches and is unexpired', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(cart());

      const r: any = req({
        headers: { 'x-cart-token': 'access-token' },
        params: { cartId: 'cart-1' },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(cartService.getCartByIdOnlyOrThrow).toHaveBeenCalledWith(
        'company-a',
        'cart-1',
      );
      expect(r.cartTokenRotated).toBe(false);
    });

    /**
     * The key isolation case: a shopper presenting a valid token for THEIR
     * cart while requesting someone else's cartId must not be let through.
     */
    it('rejects a token that does not match the requested cart', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ id: 'cart-victim', guestToken: 'victim-token' }),
      );

      const r: any = req({
        headers: { 'x-cart-token': 'attacker-token' },
        params: { cartId: 'cart-victim' },
      });
      await expect(guard.canActivate(makeCtx(r))).rejects.toThrow(
        ForbiddenException,
      );
      expect(r.cart).toBeUndefined();
    });

    it('reports a mismatch distinctly from an expiry', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ guestToken: 'other-token' }),
      );

      await guard
        .canActivate(
          makeCtx(
            req({
              headers: { 'x-cart-token': 'attacker-token' },
              params: { cartId: 'cart-1' },
            }),
          ),
        )
        .catch((e) => expect(e.message).toContain('Invalid cart token'));
      expect.assertions(1);
    });

    it('reports an expired matching token as expired', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ expiresAt: new Date(Date.now() - HOUR) }),
      );

      await guard
        .canActivate(
          makeCtx(
            req({
              headers: { 'x-cart-token': 'access-token' },
              params: { cartId: 'cart-1' },
            }),
          ),
        )
        .catch((e) => expect(e.message).toContain('Cart token expired'));
      expect.assertions(1);
    });

    it('rejects an inactive cart before any token comparison', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ status: 'converted' }),
      );

      await expect(
        guard.canActivate(
          makeCtx(
            req({
              headers: { 'x-cart-token': 'access-token' },
              params: { cartId: 'cart-1' },
            }),
          ),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('recovers via refresh token when the access token has drifted', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ guestToken: 'rotated-elsewhere' }),
      );
      cartService.refreshCartAccessToken.mockResolvedValue({
        cart: cart(),
        accessToken: 'fresh-token',
      });

      const r: any = req({
        headers: { 'x-cart-token': 'stale', 'x-cart-refresh-token': 'refresh' },
        params: { cartId: 'cart-1' },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(cartService.refreshCartAccessToken).toHaveBeenCalledWith({
        companyId: 'company-a',
        cartId: 'cart-1',
        refreshToken: 'refresh',
      });
      expect(r.cartTokenRotated).toBe(true);
    });
  });

  /**
   * "abandoned" marks a cart for the reminder email after an hour of quiet;
   * it must not cost the shopper their cart. Resuming is only ever done
   * after the token has been checked.
   */
  describe('abandoned carts', () => {
    it('resumes an abandoned cart found by its own token', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(
        cart({ status: 'abandoned' }),
      );

      const r: any = req({ headers: { 'x-cart-token': 'access-token' } });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(cartService.resumeIfAbandoned).toHaveBeenCalledWith(
        'company-a',
        expect.objectContaining({ id: 'cart-1', status: 'abandoned' }),
      );
      expect(r.cart.status).toBe('active');
    });

    it('resumes an abandoned cart when its token matches', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ status: 'abandoned' }),
      );

      const r: any = req({
        headers: { 'x-cart-token': 'access-token' },
        params: { cartId: 'cart-1' },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(r.cart.status).toBe('active');
    });

    it('never resumes someone else’s abandoned cart', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({
          id: 'cart-victim',
          status: 'abandoned',
          guestToken: 'victim-token',
        }),
      );

      await expect(
        guard.canActivate(
          makeCtx(
            req({
              headers: { 'x-cart-token': 'attacker-token' },
              params: { cartId: 'cart-victim' },
            }),
          ),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(cartService.resumeIfAbandoned).not.toHaveBeenCalled();
    });

    it('lets an abandoned cart with an expired token refresh, which resumes it', async () => {
      const guard = build();
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ status: 'abandoned', expiresAt: new Date(Date.now() - HOUR) }),
      );
      cartService.refreshCartAccessToken.mockResolvedValue({
        cart: cart({ status: 'active' }),
        accessToken: 'fresh-token',
      });

      const r: any = req({
        headers: {
          'x-cart-token': 'access-token',
          'x-cart-refresh-token': 'refresh',
        },
        params: { cartId: 'cart-1' },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(r.cart.status).toBe('active');
      expect(r.cartToken).toBe('fresh-token');
    });

    it('still rejects a converted cart', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(
        cart({ status: 'converted' }),
      );
      await expect(
        guard.canActivate(
          makeCtx(req({ headers: { 'x-cart-token': 'access-token' } })),
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(cartService.resumeIfAbandoned).not.toHaveBeenCalled();
    });
  });

  describe('checkout flow', () => {
    it('resolves the cart via the checkout, scoped by company', async () => {
      const guard = build();
      checkoutService.getCheckout.mockResolvedValue({
        id: 'checkout-1',
        cartId: 'cart-1',
      });
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(cart());

      const r: any = req({
        headers: { 'x-cart-token': 'access-token' },
        params: { checkoutId: 'checkout-1' },
      });
      await expect(guard.canActivate(makeCtx(r))).resolves.toBe(true);
      expect(checkoutService.getCheckout).toHaveBeenCalledWith(
        'company-a',
        'checkout-1',
      );
      expect(r.checkout).toMatchObject({ id: 'checkout-1' });
    });

    it('still enforces token matching on the cart behind the checkout', async () => {
      const guard = build();
      checkoutService.getCheckout.mockResolvedValue({ cartId: 'cart-victim' });
      cartService.getCartByIdOnlyOrThrow.mockResolvedValue(
        cart({ id: 'cart-victim', guestToken: 'victim-token' }),
      );

      await expect(
        guard.canActivate(
          makeCtx(
            req({
              headers: { 'x-cart-token': 'attacker-token' },
              params: { checkoutId: 'checkout-1' },
            }),
          ),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('header casing', () => {
    it('accepts canonical lowercase headers', async () => {
      const guard = build();
      cartService.getCartByGuestTokenOrThrow.mockResolvedValue(cart());

      await expect(
        guard.canActivate(
          makeCtx(req({ headers: { 'x-cart-token': 'access-token' } })),
        ),
      ).resolves.toBe(true);
    });
  });
});
