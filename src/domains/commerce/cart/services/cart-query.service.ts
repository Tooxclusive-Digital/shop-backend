// cart-query.service.ts
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, desc, ilike, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  carts,
  cartItems,
  products,
  productVariants,
  productImages,
} from 'src/infrastructure/drizzle/schema';
import {
  bundleSelectionsOf,
  stockLinesOf,
} from 'src/domains/catalog/utils/bundle-selections';
import { photosOnly } from 'src/domains/catalog/utils/product-media';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';

@Injectable()
export class CartQueryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly availability: InventoryAvailabilityService,
  ) {}

  async getCartByIdOnlyOrThrow(companyId: string, cartId: string) {
    const cart = await this.db.query.carts.findFirst({
      where: and(eq(carts.companyId, companyId), eq(carts.id, cartId)),
    });
    if (!cart) throw new NotFoundException('Cart not found');
    return cart;
  }

  async getCartByIdOrThrow(companyId: string, storeId: string, cartId: string) {
    const cart = await this.db.query.carts.findFirst({
      where: and(
        eq(carts.companyId, companyId),
        eq(carts.storeId, storeId),
        eq(carts.id, cartId),
      ),
    });
    if (!cart) throw new NotFoundException('Cart not found');
    return cart;
  }

  async getCartByGuestTokenOrThrow(companyId: string, guestToken: string) {
    const cart = await this.db.query.carts.findFirst({
      where: and(
        eq(carts.companyId, companyId),
        eq(carts.guestToken, guestToken),
        eq(carts.status, 'active' as any),
      ),
    });
    if (!cart) throw new NotFoundException('Cart not found');
    return cart;
  }

  async getCartItems(companyId: string, storeId: string, cartId: string) {
    // Primary image per product: variant-level linkage (productVariants.imageId)
    // is frequently unpopulated in this schema, so fall back to the product's
    // lowest-`position` image.
    const primaryImages = this.db
      .selectDistinctOn([productImages.productId], {
        productId: productImages.productId,
        url: productImages.url,
      })
      .from(productImages)
      .where(
        and(
          eq(productImages.companyId, companyId),
          photosOnly(productImages.mimeType),
        ),
      )
      .orderBy(productImages.productId, productImages.position)
      .as('primary_images');

    const [items, cart] = await Promise.all([
      this.db
        .select({
          id: cartItems.id,
          cartId: cartItems.cartId,
          productId: cartItems.productId,
          variantId: cartItems.variantId,
          name: cartItems.name,
          sku: cartItems.sku,
          quantity: cartItems.quantity,
          unitPrice: cartItems.unitPrice,
          lineTotal: cartItems.lineTotal,
          metadata: cartItems.metadata,

          weightKg: productVariants.weight,
          variantTitle: productVariants.title,
          image: sql<
            string | null
          >`COALESCE(${productImages.url}, ${primaryImages.url})`,
          slug: products.slug,
          cartItemId: cartItems.id,
        })
        .from(cartItems)
        .innerJoin(
          products,
          and(
            eq(products.id, cartItems.productId),
            eq(products.companyId, companyId),
            eq(products.storeId, storeId),
          ),
        )
        .leftJoin(
          productVariants,
          and(
            eq(productVariants.id, cartItems.variantId),
            eq(productVariants.companyId, companyId),
          ),
        )
        .leftJoin(productImages, eq(productImages.id, productVariants.imageId))
        .leftJoin(
          primaryImages,
          eq(primaryImages.productId, cartItems.productId),
        )
        .where(
          and(eq(cartItems.companyId, companyId), eq(cartItems.cartId, cartId)),
        )
        .execute(),
      this.db.query.carts.findFirst({
        where: and(eq(carts.companyId, companyId), eq(carts.id, cartId)),
        columns: { channel: true, originInventoryLocationId: true },
      }),
    ]);

    // What each line can go up to: what an order can take, from the till's
    // own location for a POS sale, or the online locations added up
    // (checkout gathers an online order where it ships from,
    // online-stock.ts).
    const shops =
      cart?.channel === 'pos'
        ? cart.originInventoryLocationId
          ? [cart.originInventoryLocationId]
          : []
        : await this.availability.getOnlineLocationIds(companyId, storeId);
    // A bundle line goes up to what its picks can make: its own variant is
    // a placeholder with no stock.
    const bundles = items.filter((it) => bundleSelectionsOf(it));
    const [most, mostBundles] = await Promise.all([
      this.availability.mostOneOrderCanTake(
        companyId,
        items
          .filter((it) => !bundles.includes(it))
          .map((it) => it.variantId)
          .filter((id): id is string => !!id),
        shops,
      ),
      this.availability.mostOneOrderCanMake(
        companyId,
        new Map(
          bundles.map((it) => [it.id, stockLinesOf([{ ...it, quantity: 1 }])]),
        ),
        shops,
      ),
    ]);

    return items.map((it) => {
      const qtyInCart = Number(it.quantity ?? 0);

      // ✅ sellable right now (what FE should allow adding/increasing)
      const sellableQty =
        mostBundles.get(it.id) ?? most.get(it.variantId ?? '') ?? 0;

      // ✅ IMPORTANT:
      // maxQty must include current qty (so select can render current value even if sellable is 0)
      const maxQty = Math.max(qtyInCart, sellableQty);

      return {
        ...it,

        sellableQty,

        // FE expects maxQty
        maxQty,

        // stockStatus should reflect sellable (but don't mark out-of-stock if user already has it)
        stockStatus:
          sellableQty > 0 || qtyInCart > 0 ? 'instock' : 'outofstock',
      };
    });
  }

  async listCarts(
    companyId: string,
    q?: {
      status?: string;
      search?: string;
      customerId?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const limit = Math.min(Number(q?.limit ?? 50), 200);
    const offset = Number(q?.offset ?? 0);

    const where = and(
      eq(carts.companyId, companyId),
      q?.status ? eq(carts.status, q.status as any) : undefined,
      q?.customerId ? eq(carts.customerId, q.customerId) : undefined,
      q?.search
        ? or(
            ilike(carts.guestToken, `%${q.search}%`),
            ilike(carts.id, `%${q.search}%`),
            ilike(carts.customerId, `%${q.search}%`),
          )
        : undefined,
    );

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'carts',
        'list',
        'v1',
        q?.status ?? 'all',
        q?.customerId ?? 'all',
        q?.search ?? '',
        String(limit),
        String(offset),
      ],
      async () => {
        const rows = await this.db
          .select({
            id: carts.id,
            cartId: carts.cartId,
            status: carts.status,
            ownerType: carts.ownerType,
            customerId: carts.customerId,
            guestToken: carts.guestToken,
            currency: carts.currency,
            subtotal: carts.subtotal,
            shippingTotal: carts.shippingTotal,
            total: carts.total,
            selectedShippingMethodLabel: carts.selectedShippingMethodLabel,
            lastActivityAt: carts.lastActivityAt,
            expiresAt: carts.expiresAt,
            createdAt: carts.createdAt,
          })
          .from(carts)
          .where(where as any)
          .orderBy(desc(carts.lastActivityAt))
          .limit(limit)
          .offset(offset)
          .execute();

        const [{ count }] = await this.db
          .select({ count: sql<number>`count(*)` })
          .from(carts)
          .where(where as any)
          .execute();

        return { rows, count: Number(count ?? 0), limit, offset };
      },
    );
  }

  async getCart(companyId: string, storeId: string, cartId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      // v3: each line's most is what one order can take, bundles by their picks
      ['carts', 'cart', 'store', storeId, cartId, 'v3'],
      async () => {
        const cart = await this.getCartByIdOrThrow(companyId, storeId, cartId);
        const items = await this.getCartItems(companyId, storeId, cartId);
        return { ...cart, items };
      },
    );
  }
}
