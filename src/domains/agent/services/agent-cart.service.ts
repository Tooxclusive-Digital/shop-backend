import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { cartItems, carts } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CartService } from 'src/domains/commerce/cart/cart.service';
import { money } from '../money';

/** The chat a cart belongs to, from the signed conversation context. */
export type ChatCartScope = {
  companyId: string;
  storeId: string;
  conversationId: string;
  /** Null is a guest. */
  customerId: string | null;
  /** 'try' keeps the cart out of the shop's carts. */
  mode: 'try' | 'live';
};

/** A line of the chat's cart. */
export type ChatCartLine = {
  productId: string;
  variantId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
};

/** A line to set in the chat's cart. Quantity 0 takes it out. */
export type ChatCartChange = ChatCartLine & { variantId: string; slug: string };

// The same window as the abandoned-cart reminder's link.
const LINK_TTL_MS = 48 * 60 * 60 * 1000;
// A link about to run out is replaced, not handed out again.
const LINK_MIN_LEFT_MS = 60 * 60 * 1000;
// A Try chat's cart: long enough for any test.
const TRY_CART_TTL_SECONDS = 24 * 60 * 60;

/** The cart as the agent and the customer see it: items and subtotal. */
export function cartSummary(lines: ChatCartLine[], currency: string) {
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  return {
    items: lines.map((l) => ({
      name: l.name,
      quantity: l.quantity,
      price: money(l.unitPrice, currency),
    })),
    subtotal: money(subtotal, currency),
  };
}

/**
 * A cart line's name as a person would say it. The cart names a line
 * "product - option", and a product with no options has one option named
 * like the product (or "Default Title" from a Shopify import): "Brass arc
 * floor lamp - Brass arc floor lamp" reads as "Brass arc floor lamp".
 */
export function lineName(name: string): string {
  const at = name.lastIndexOf(' - ');
  if (at < 0) return name;
  const product = name.slice(0, at);
  const option = name.slice(at + 3);
  return option.toLowerCase() === product.toLowerCase() ||
    /^default( title)?$/i.test(option)
    ? product
    : name;
}

const sameLine = (
  a: { productId: string; variantId: string | null },
  b: { productId: string; variantId: string | null },
) => a.productId === b.productId && (a.variantId ?? null) === b.variantId;

/**
 * One cart per chat (Tyler, 2026-11-18): what the customer chooses is
 * kept here as they choose it, so a long chat can't lose it, and every
 * link opens the same cart with everything in it.
 *
 * Live, it's a real cart, tied to the chat in its metadata, until it
 * becomes an order; the next choice then starts a new one. Trying it in
 * the admin, it's kept in the cache instead: a real cart would show among
 * the store's abandoned carts.
 */
@Injectable()
export class AgentCartService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly carts: CartService,
    private readonly cache: CacheService,
  ) {}

  /** What's in the chat's cart; empty before anything is chosen. */
  async lines(scope: ChatCartScope): Promise<ChatCartLine[]> {
    if (scope.mode === 'try') {
      return (await this.cache.get<ChatCartLine[]>(tryKey(scope))) ?? [];
    }
    const cart = await this.find(scope);
    return cart ? this.readLines(scope.companyId, cart.id) : [];
  }

  /**
   * Sets each line's quantity, adding it if it's new and taking it out at
   * 0. Everything else in the cart stays. Returns the cart after.
   */
  async apply(
    scope: ChatCartScope,
    changes: ChatCartChange[],
    currency: string,
  ): Promise<ChatCartLine[]> {
    if (scope.mode === 'try') {
      const lines = await this.lines(scope);
      for (const c of changes) {
        const at = lines.findIndex((l) => sameLine(l, c));
        if (c.quantity <= 0) {
          if (at >= 0) lines.splice(at, 1);
          continue;
        }
        const line: ChatCartLine = {
          productId: c.productId,
          variantId: c.variantId,
          name: c.name,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
        };
        if (at >= 0) lines[at] = line;
        else lines.push(line);
      }
      await this.cache.set(tryKey(scope), lines, {
        ttlSeconds: TRY_CART_TTL_SECONDS,
      });
      return lines;
    }

    const { companyId, storeId } = scope;
    let cartId = (await this.find(scope))?.id;
    if (!cartId) {
      if (changes.every((c) => c.quantity <= 0)) return [];
      cartId = await this.create(scope, currency);
    }
    const rows = await this.db
      .select({
        id: cartItems.id,
        productId: cartItems.productId,
        variantId: cartItems.variantId,
        quantity: cartItems.quantity,
      })
      .from(cartItems)
      .where(
        and(eq(cartItems.cartId, cartId), eq(cartItems.companyId, companyId)),
      );
    for (const c of changes) {
      const row = rows.find((r) => sameLine(r, c));
      if (c.quantity <= 0) {
        if (row)
          await this.carts.removeItem(companyId, storeId, cartId, row.id);
      } else if (row) {
        if (row.quantity !== c.quantity) {
          await this.carts.updateItemQuantity(
            companyId,
            storeId,
            cartId,
            row.id,
            { quantity: c.quantity },
          );
        }
      } else {
        await this.carts.addItem(companyId, storeId, cartId, {
          productId: c.productId,
          variantId: c.variantId,
          quantity: c.quantity,
          slug: c.slug,
        });
      }
    }
    return this.readLines(companyId, cartId);
  }

  /**
   * The link that opens the chat's cart on the shop's website, or null
   * when there's no cart. A link already sent keeps working: it's handed
   * out again while it has time left, and opens the cart as it is now.
   */
  async link(scope: ChatCartScope, base: string): Promise<string | null> {
    const cart = await this.find(scope);
    if (!cart) return null;
    const now = Date.now();
    const valid =
      cart.recoveryToken &&
      cart.recoveryTokenExpiresAt &&
      cart.recoveryTokenExpiresAt.getTime() > now + LINK_MIN_LEFT_MS;
    const token = valid
      ? (cart.recoveryToken as string)
      : randomBytes(32).toString('hex');
    await this.db
      .update(carts)
      .set({
        recoveryToken: token,
        recoveryTokenExpiresAt: new Date(now + LINK_TTL_MS),
      })
      .where(and(eq(carts.id, cart.id), eq(carts.companyId, scope.companyId)));
    return `${base}/cart/recover?token=${token}`;
  }

  /** The chat's cart: the newest one tied to it that isn't an order yet. */
  private async find(scope: ChatCartScope) {
    const [cart] = await this.db
      .select({
        id: carts.id,
        recoveryToken: carts.recoveryToken,
        recoveryTokenExpiresAt: carts.recoveryTokenExpiresAt,
      })
      .from(carts)
      .where(
        and(
          eq(carts.companyId, scope.companyId),
          eq(carts.storeId, scope.storeId),
          sql`${carts.metadata} ->> 'agentConversationId' = ${scope.conversationId}`,
          ne(carts.status, 'converted'),
          isNull(carts.convertedOrderId),
        ),
      )
      .orderBy(desc(carts.createdAt))
      .limit(1);
    return cart ?? null;
  }

  /** A new cart for the chat; its id. */
  private async create(scope: ChatCartScope, currency: string) {
    const cart = await this.carts.createCart(scope.companyId, scope.storeId, {
      customerId: scope.customerId ?? undefined,
      currency,
      channel: 'online',
    });
    await this.db
      .update(carts)
      .set({ metadata: { agentConversationId: scope.conversationId } })
      .where(and(eq(carts.id, cart.id), eq(carts.companyId, scope.companyId)));
    return cart.id as string;
  }

  private async readLines(
    companyId: string,
    cartId: string,
  ): Promise<ChatCartLine[]> {
    const rows = await this.db
      .select({
        productId: cartItems.productId,
        variantId: cartItems.variantId,
        name: cartItems.name,
        quantity: cartItems.quantity,
        unitPrice: cartItems.unitPrice,
      })
      .from(cartItems)
      .where(
        and(eq(cartItems.cartId, cartId), eq(cartItems.companyId, companyId)),
      )
      .orderBy(asc(cartItems.createdAt));
    return rows.map((r) => ({
      ...r,
      name: lineName(r.name),
      unitPrice: Number(r.unitPrice),
    }));
  }
}

const tryKey = (scope: ChatCartScope) =>
  `agent:try-cart:${scope.companyId}:${scope.conversationId}`;
