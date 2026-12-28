import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  carts,
  cartItems,
  customers,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { AbandonedCartNotificationService } from 'src/domains/notification/email/services/abandoned-cart-notification.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { EMAIL_CREDIT_COST } from 'src/domains/subscriptions/credits/inputs/credits.types';
import { DiscountValidationService } from '../../discounts/services/discount-validation.service';
import { CartTotalsService } from './cart-totals.service';
import { CART_LIFETIME_DAYS } from './cart-token.service';
import { StoresService } from '../../stores/stores.service';

// How long before an active cart is considered abandoned (ms)
const ABANDON_AFTER_MS = 60 * 60 * 1000; // 1 hour
// Recovery token validity
const RECOVERY_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

// Locale follows the currency: pinned to en-NG, a non-naira store's
// recovery email printed the ISO code ("USD 90") instead of a symbol.
const CURRENCY_LOCALES: Record<string, string> = {
  NGN: 'en-NG',
  GHS: 'en-GH',
  KES: 'en-KE',
  ZAR: 'en-ZA',
  GBP: 'en-GB',
  USD: 'en-US',
  EUR: 'en-IE',
  CAD: 'en-CA',
  AUD: 'en-AU',
  PAB: 'es-PA',
};

function formatMoney(minor: number, currency: string): string {
  const code = (currency || 'NGN').toUpperCase();
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALES[code], {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 0,
    }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

@Injectable()
export class AbandonedCartService {
  private readonly logger = new Logger(AbandonedCartService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly notifications: AbandonedCartNotificationService,
    private readonly config: ConfigService,
    private readonly cache: CacheService,
    private readonly credits: CreditService,
    private readonly companySettings: CompanySettingsService,
    private readonly discountValidation: DiscountValidationService,
    private readonly cartTotals: CartTotalsService,
    private readonly stores: StoresService,
  ) {}

  // ── Called by cron every 30 min ───────────────────────────────────────────

  async markAndNotifyAbandoned(): Promise<void> {
    const cutoff = new Date(Date.now() - ABANDON_AFTER_MS);

    // Find active carts that have gone quiet and not converted
    const stale = await this.db
      .select({
        id: carts.id,
        companyId: carts.companyId,
        storeId: carts.storeId,
        customerId: carts.customerId,
        total: carts.total,
        currency: carts.currency,
        appliedDiscountCodeId: carts.appliedDiscountCodeId,
      })
      .from(carts)
      .where(
        and(
          eq(carts.status, 'active'),
          // Storefront carts only: a till's cart is the cashier's, not a
          // shopper who wandered off, and has nobody to remind.
          eq(carts.channel, 'online'),
          lte(carts.lastActivityAt, cutoff),
          isNull(carts.convertedOrderId),
          // Once per cart: a resumed cart keeps abandonedAt, so going quiet
          // again doesn't send a second reminder.
          isNull(carts.abandonedAt),
          // Nobody is reminded of what they can't buy: a basket with samples
          // in it, or in a shop that isn't selling.
          sql`NOT EXISTS (
            SELECT 1 FROM cart_items ci JOIN products p ON p.id = ci.product_id
            WHERE ci.cart_id = ${carts.id} AND p.store_id <> ${carts.storeId}
          )`,
          sql`EXISTS (
            SELECT 1 FROM stores s
            WHERE s.id = ${carts.storeId} AND NOT s.shows_samples
              AND EXISTS (
                SELECT 1 FROM storefront_overrides o
                WHERE o.store_id = s.id AND o.status = 'published'
              )
          )`,
        ),
      );

    if (!stale.length) return;

    this.logger.log(
      `[AbandonedCart] Marking ${stale.length} carts as abandoned`,
    );

    const now = new Date();
    await this.db
      .update(carts)
      .set({ status: 'abandoned', abandonedAt: now })
      .where(
        inArray(
          carts.id,
          stale.map((c) => c.id),
        ),
      );

    // Give back the discount-code use each abandoned cart holds — applying
    // a code reserves a use, and a limited code otherwise runs out on
    // carts nobody completes. The code comes off the cart too (totals
    // recalculated): left applied, a recovered cart would check out with
    // the discount but no recorded use. A returning shopper re-applies it
    // if it's still valid. Done before the emails so they show the total
    // the shopper will actually see.
    for (const c of stale) {
      if (!c.appliedDiscountCodeId) continue;
      try {
        await this.discountValidation.releaseRedemption(c.id);
        await this.db
          .update(carts)
          .set({ appliedDiscountCodeId: null })
          .where(and(eq(carts.companyId, c.companyId), eq(carts.id, c.id)));
        const updated = await this.cartTotals.recalculateTotals(
          c.companyId,
          c.storeId,
          c.id,
        );
        if ((updated as any)?.total != null) c.total = (updated as any).total;
      } catch (err: any) {
        this.logger.warn(
          `[AbandonedCart] Could not release the discount on cart ${c.id}: ${err?.message}`,
        );
      }
    }

    // Auto-send recovery emails for carts with identified customers, for
    // the companies that asked for it. This runs every half hour against
    // every company, so without the check it mails a merchant's
    // customers on their behalf whether or not they ever turned recovery
    // on — the one plugin that does something rather than showing
    // something, and the reason it exists.
    //
    // Resolved once per company, not per cart: a sweep can carry many
    // carts for the same merchant, and this is a cached read either way.
    const companyIds = [...new Set(stale.map((c) => c.companyId))];
    const recoveryOn = new Map(
      await Promise.all(
        companyIds.map(
          async (id) =>
            [
              id,
              await this.companySettings.isPluginEnabled(id, 'abandoned_carts'),
            ] as const,
        ),
      ),
    );

    for (const cart of stale) {
      if (!cart.customerId) continue;
      if (!recoveryOn.get(cart.companyId)) continue;
      try {
        await this.sendRecoveryEmailForCart(cart.id, cart.companyId);
      } catch (err: any) {
        this.logger.warn(
          `[AbandonedCart] Failed to send recovery for cart ${cart.id}: ${err?.message}`,
        );
      }
    }

    // Bust the list cache for every affected company
    await Promise.all(
      companyIds.map((id) => this.cache.bumpCompanyVersion(id)),
    );
  }

  // ── Admin: list abandoned carts ───────────────────────────────────────────

  // Usage signal for the admin nav's progressive disclosure — "has this
  // merchant ever had an abandoned cart" — not a full listing, just a
  // cheap count.
  async countAbandonedCarts(
    companyId: string,
    storeId?: string | null,
  ): Promise<number> {
    const cacheKey = ['abandoned-carts', 'count', storeId ?? 'all'];
    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where = and(
        eq(carts.companyId, companyId),
        sql`${carts.abandonedAt} IS NOT NULL`,
        storeId ? eq(carts.storeId, storeId) : undefined,
      );

      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)` })
        .from(carts)
        .where(where);

      return Number(count ?? 0);
    });
  }

  async listAbandonedCarts(
    companyId: string,
    opts: { limit: number; offset: number; storeId?: string | null },
  ) {
    const cacheKey = [
      'abandoned-carts',
      opts.storeId ?? 'all',
      String(opts.limit),
      String(opts.offset),
    ];
    return this.cache.getOrSetVersioned(
      companyId,
      cacheKey,
      () =>
        this.db
          .select({
            id: carts.id,
            storeId: carts.storeId,
            storeName: stores.name,
            customerId: carts.customerId,
            customerEmail: customers.billingEmail,
            customerFirstName: customers.firstName,
            customerLastName: customers.lastName,
            currency: carts.currency,
            total: carts.total,
            abandonedAt: carts.abandonedAt,
            recoverySentAt: carts.recoverySentAt,
            itemCount: sql<number>`(
            SELECT COUNT(*) FROM cart_items ci WHERE ci.cart_id = ${carts.id}
          )::int`,
          })
          .from(carts)
          .leftJoin(customers, eq(customers.id, carts.customerId))
          .leftJoin(stores, eq(stores.id, carts.storeId))
          .where(
            and(
              eq(carts.companyId, companyId),
              eq(carts.status, 'abandoned'),
              sql`(SELECT COUNT(*) FROM cart_items ci WHERE ci.cart_id = ${carts.id}) > 0`,
              opts.storeId ? eq(carts.storeId, opts.storeId) : undefined,
            ),
          )
          .orderBy(sql`${carts.abandonedAt} DESC NULLS LAST`)
          .limit(opts.limit)
          .offset(opts.offset),
      { ttlSeconds: 120 },
    );
  }

  // ── Admin: get single cart with items ─────────────────────────────────────

  async getAbandonedCart(companyId: string, cartId: string) {
    const [cart] = await this.db
      .select({
        id: carts.id,
        storeId: carts.storeId,
        storeName: stores.name,
        customerId: carts.customerId,
        customerEmail: customers.billingEmail,
        customerFirstName: customers.firstName,
        customerLastName: customers.lastName,
        currency: carts.currency,
        total: carts.total,
        subtotal: carts.subtotal,
        abandonedAt: carts.abandonedAt,
        recoverySentAt: carts.recoverySentAt,
        recoveryTokenExpiresAt: carts.recoveryTokenExpiresAt,
      })
      .from(carts)
      .leftJoin(customers, eq(customers.id, carts.customerId))
      .leftJoin(stores, eq(stores.id, carts.storeId))
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)));

    if (!cart) throw new NotFoundException('Cart not found');

    const items = await this.db
      .select({
        id: cartItems.id,
        name: cartItems.name,
        sku: cartItems.sku,
        quantity: cartItems.quantity,
        unitPrice: cartItems.unitPrice,
        lineTotal: cartItems.lineTotal,
        // The photo the reminder email shows: the chosen variant's own,
        // else the product's main one, else its first. None at all and
        // the email lists the item without a picture.
        imageUrl: sql<string | null>`(
          SELECT pi.url FROM product_images pi
          WHERE pi.product_id = ${cartItems.productId}
            AND pi.deleted_at IS NULL
          ORDER BY
            (pi.variant_id IS NOT DISTINCT FROM ${cartItems.variantId}) DESC,
            COALESCE(pi.id = (
              SELECT p.default_image_id FROM products p
              WHERE p.id = ${cartItems.productId}
            ), false) DESC,
            pi.position
          LIMIT 1
        )`,
      })
      .from(cartItems)
      .where(eq(cartItems.cartId, cartId));

    return { ...cart, items };
  }

  // ── Admin: manually trigger recovery email ────────────────────────────────

  async sendRecovery(companyId: string, cartId: string) {
    const [cart] = await this.db
      .select({
        id: carts.id,
        companyId: carts.companyId,
        status: carts.status,
      })
      .from(carts)
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)));

    if (!cart) throw new NotFoundException('Cart not found');
    if (cart.status !== 'abandoned') {
      throw new BadRequestException('Cart is not abandoned');
    }

    await this.sendRecoveryEmailForCart(cartId, companyId);
    return { sent: true };
  }

  // ── Storefront: recover cart by token ─────────────────────────────────────

  /**
   * Restores a cart from the reminder email's link, scoped to the store
   * whose domain the link was opened on.
   *
   * Returns everything the storefront needs to hold the cart again,
   * including a fresh refresh token: only its hash is stored, so the
   * original can't be handed back, and the link itself proves the cart is
   * the shopper's. The link works once.
   */
  async recoverByToken(token: string, companyId: string) {
    if (!token) throw new BadRequestException('Recovery token required');

    const [cart] = await this.db
      .select({
        id: carts.id,
        status: carts.status,
        convertedOrderId: carts.convertedOrderId,
        guestToken: carts.guestToken,
        customerId: carts.customerId,
        recoveryTokenExpiresAt: carts.recoveryTokenExpiresAt,
        companyId: carts.companyId,
        storeId: carts.storeId,
      })
      .from(carts)
      .where(
        and(eq(carts.recoveryToken, token), eq(carts.companyId, companyId)),
      );

    if (!cart) throw new NotFoundException('Invalid or expired recovery link');

    // A shopper can come back on their own and buy before clicking the
    // reminder; the link must not reopen a cart that became an order.
    if (cart.convertedOrderId || cart.status === 'converted') {
      throw new BadRequestException('This cart has already been ordered');
    }

    if (
      cart.recoveryTokenExpiresAt &&
      cart.recoveryTokenExpiresAt < new Date()
    ) {
      throw new BadRequestException('Recovery link has expired');
    }

    // Re-activate the cart. abandonedAt stays, as when a shopper comes
    // back on their own, so a recovered cart isn't reminded about again.
    const now = Date.now();
    const refreshToken = randomBytes(32).toString('base64url');
    await this.db
      .update(carts)
      .set({
        status: 'active',
        recoveryToken: null,
        recoveryTokenExpiresAt: null,
        lastActivityAt: new Date(now),
        expiresAt: new Date(now + 24 * 60 * 60 * 1000),
        guestRefreshTokenHash: createHash('sha256')
          .update(refreshToken)
          .digest('hex'),
        guestRefreshTokenExpiresAt: new Date(
          now + CART_LIFETIME_DAYS * 24 * 60 * 60 * 1000,
        ),
      })
      .where(eq(carts.id, cart.id));

    const items = await this.db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));

    return {
      cartId: cart.id,
      guestToken: cart.guestToken,
      guestRefreshToken: refreshToken,
      customerId: cart.customerId,
      storeId: cart.storeId,
      items,
    };
  }

  // ── Internal helper ───────────────────────────────────────────────────────

  private async sendRecoveryEmailForCart(
    cartId: string,
    companyId: string,
  ): Promise<void> {
    const detail = await this.getAbandonedCart(companyId, cartId);

    if (!detail.customerEmail) {
      this.logger.debug(
        `[AbandonedCart] No email for cart ${cartId}, skipping`,
      );
      return;
    }

    // The link goes to the cart's own store — its primary domain, or the
    // salescenta.com subdomain every store gets. It used to be one
    // STOREFRONT_URL for the whole platform, so every merchant's shoppers
    // were sent to the same storefront. A store with no domain has
    // nowhere to send them, so nothing is sent and no credit is spent.
    const { url: storeUrl } = detail.storeId
      ? await this.stores.getPrimaryStoreUrl(companyId, detail.storeId)
      : { url: null };
    if (!storeUrl) {
      this.logger.warn(
        `[AbandonedCart] Store ${detail.storeId} has no domain; no reminder for cart ${cartId}`,
      );
      return;
    }

    // Debit one email's credits — throws BadRequestException if insufficient
    await this.credits.debit(
      companyId,
      EMAIL_CREDIT_COST,
      'email',
      'abandoned-cart',
      cartId,
    );

    // Generate / refresh recovery token
    const token = randomBytes(32).toString('hex');
    const tokenExpiry = new Date(Date.now() + RECOVERY_TTL_MS);

    await this.db
      .update(carts)
      .set({
        recoveryToken: token,
        recoveryTokenExpiresAt: tokenExpiry,
        recoverySentAt: new Date(),
      })
      .where(eq(carts.id, cartId));

    const recoveryUrl = `${storeUrl.replace(/\/+$/, '')}/cart/recover?token=${token}`;

    const customerName =
      [detail.customerFirstName, detail.customerLastName]
        .filter(Boolean)
        .join(' ') || null;

    const totalMinor = Math.round(Number(detail.total ?? 0) * 100);

    try {
      await this.notifications.sendRecoveryEmail({
        to: detail.customerEmail,
        companyId,
        storeId: detail.storeId,
        storeName: detail.storeName ?? 'Store',
        customerName,
        cartTotal: formatMoney(totalMinor, detail.currency ?? 'NGN'),
        currency: detail.currency ?? 'NGN',
        items: detail.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          unitPrice: formatMoney(
            Math.round(Number(i.unitPrice ?? 0) * 100),
            detail.currency ?? 'NGN',
          ),
          imageUrl: i.imageUrl ?? null,
        })),
        recoveryUrl,
        recoveryToken: token,
        abandonedAt: detail.abandonedAt?.toISOString() ?? null,
      });
    } catch (err: any) {
      // Refund the credits if the email provider failed
      await this.credits.refund(
        companyId,
        EMAIL_CREDIT_COST,
        'email',
        'abandoned-cart',
        cartId,
        'Email send failed',
      );
      throw err;
    }

    await this.cache.bumpCompanyVersion(companyId);

    this.logger.log(
      `[AbandonedCart] Recovery email sent for cart ${cartId} → ${detail.customerEmail}`,
    );
  }
}
