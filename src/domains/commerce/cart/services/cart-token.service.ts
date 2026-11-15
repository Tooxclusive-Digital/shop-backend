// cart-token.service.ts
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { carts } from 'src/infrastructure/drizzle/schema';
import { createHash, randomBytes } from 'node:crypto';

/**
 * A cart's access token: random, and only ever compared with the copy on
 * the cart row (CartTokenGuard), never decoded.
 *
 * It used to be the staff 2FA token (generateTempToken) built from
 * `{ email: 'guest' }`: nothing random in it, so two carts started in the
 * same second got the same token and the second failed on
 * carts_guest_token_uniq (a 500 on "Add to cart" when two shoppers arrive
 * together). And it was a `purpose: '2fa'` login-step token signed with
 * the staff secret, which a cart has no business holding.
 */
export function newCartToken(): string {
  return randomBytes(32).toString('base64url');
}

/** How long a cart lasts after the shopper's last visit. */
export const CART_LIFETIME_DAYS = 30;

/**
 * Whether a shopper's own token can still use this cart. "abandoned" is
 * only a mark for the reminder email, set after an hour of quiet, so a
 * shopper who comes back carries on with the same cart rather than
 * finding it empty. Converted and expired carts stay closed.
 */
export const isResumableCartStatus = (status: string | null | undefined) =>
  status === 'active' || status === 'abandoned';

@Injectable()
export class CartTokenService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  // ---- MOVED HELPERS (unchanged) ----
  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private isExpired(expiresAt?: Date | string | null) {
    if (!expiresAt) return false;
    return new Date(expiresAt).getTime() < Date.now();
  }

  private computeCartExpiryFromNow(hours = 24) {
    const now = new Date();
    return new Date(now.getTime() + 1000 * 60 * 60 * hours);
  }

  // ---- MOVED METHODS (unchanged) ----

  async refreshCartAccessToken(args: {
    companyId: string;
    cartId: string;
    refreshToken: string;
  }): Promise<{ cart: any; accessToken: string; rotated: boolean }> {
    const { companyId, cartId, refreshToken } = args;
    return this.db.transaction(async (tx) => {
      const [cart] = await tx
        .select()
        .from(carts)
        .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
        .execute();

      if (!cart) throw new ForbiddenException('Cart not found');
      if (!isResumableCartStatus(cart.status))
        throw new ForbiddenException('Cart is not active');

      if (!cart.guestRefreshTokenHash || !cart.guestRefreshTokenExpiresAt) {
        throw new ForbiddenException('Missing refresh token');
      }

      const expired =
        new Date(cart.guestRefreshTokenExpiresAt).getTime() < Date.now();
      if (expired) throw new ForbiddenException('Refresh token expired');

      const incomingHash = this.hashToken(refreshToken);
      if (incomingHash !== cart.guestRefreshTokenHash) {
        throw new ForbiddenException('Invalid refresh token');
      }

      const newAccessToken = newCartToken();

      const now = new Date();
      const newAccessExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      // The refresh token has just been checked, so an abandoned cart is
      // the shopper's to resume. Its window is pushed out too, so a cart
      // lasts CART_LIFETIME_DAYS from the last visit rather than from the
      // day it was made. abandonedAt stays set: the sweep skips carts it
      // has already flagged, so nobody gets the reminder email twice.
      const [updated] = await tx
        .update(carts)
        .set({
          guestToken: newAccessToken,
          expiresAt: newAccessExpiresAt,
          lastActivityAt: now,
          status: 'active',
          guestRefreshTokenExpiresAt: new Date(
            now.getTime() + CART_LIFETIME_DAYS * 24 * 60 * 60 * 1000,
          ),
        } as any)
        .where(and(eq(carts.companyId, companyId), eq(carts.id, cart.id)))
        .returning()
        .execute();

      return { cart: updated, accessToken: newAccessToken, rotated: true };
    });
  }

  /**
   * Resumes an abandoned cart whose token has already been checked by the
   * caller. Never call it before that check: anyone who knew a cart's id
   * could otherwise revive it. A no-op for a cart that isn't abandoned.
   */
  async resumeIfAbandoned(companyId: string, cart: any): Promise<any> {
    if (cart?.status !== 'abandoned') return cart;

    const [updated] = await this.db
      .update(carts)
      .set({ status: 'active', lastActivityAt: new Date() })
      .where(
        and(
          eq(carts.companyId, companyId),
          eq(carts.id, cart.id),
          eq(carts.status, 'abandoned'),
        ),
      )
      .returning()
      .execute();

    return updated ?? { ...cart, status: 'active' };
  }

  async validateOrRotateGuestToken(args: {
    companyId: string;
    cartId: string;
    token: string;
    extendHours?: number;
  }): Promise<{ cart: any; token: string; rotated: boolean }> {
    const extendHours = args.extendHours ?? 24;

    return this.db.transaction(async (tx) => {
      const [cart] = await tx
        .select()
        .from(carts)
        .where(
          and(eq(carts.companyId, args.companyId), eq(carts.id, args.cartId)),
        )
        .execute();

      if (!cart) throw new ForbiddenException('Cart not found');
      if (cart.status !== 'active')
        throw new ForbiddenException('Cart is not active');

      if (!cart.guestToken || cart.guestToken !== args.token) {
        throw new ForbiddenException('Invalid cart token');
      }

      const expired = this.isExpired(cart.expiresAt);

      if (!expired) {
        return { cart, token: cart.guestToken, rotated: false };
      }

      const now = new Date();
      const newExpiresAt = this.computeCartExpiryFromNow(extendHours);

      const newToken = newCartToken();

      const [updated] = await tx
        .update(carts)
        .set({
          guestToken: newToken,
          expiresAt: newExpiresAt,
          lastActivityAt: now,
        } as any)
        .where(
          and(eq(carts.companyId, args.companyId), eq(carts.id, args.cartId)),
        )
        .returning()
        .execute();

      return { cart: updated, token: newToken, rotated: true };
    });
  }
}
