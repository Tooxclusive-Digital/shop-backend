// cart-item-mutation.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, sql, SQL } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';

import {
  carts,
  cartItems,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';

import { CartQueryService } from './cart-query.service';
import { AddCartItemInput } from '../input/add-cart-item.type';
import { UpdateCartItemInput } from '../input/update-cart-item.type';
import { CartTotalsService } from './cart-totals.service';
import { InventoryAvailabilityService } from '../../inventory/services/inventory-availability.service';
import { BundleAvailabilityService } from 'src/domains/catalog/services/bundle-availability.service';
import { DiscountValidationService } from '../../discounts/services/discount-validation.service';
import { AddBundleItemInput } from '../input/add-bundle-item.type';
import { bundleSelectionKey } from 'src/domains/catalog/utils/bundle-selections';

type Money = string;

/**
 * What writes a line: the transaction it belongs to, handed over. The
 * service is one object for every request, so a transaction must never be
 * kept on it: another shopper's add would run inside it, or after it ended.
 */
type Writer = Pick<db, 'insert' | 'update'>;

/** The shop whose products another shop is showing as samples. */
export type SampleLender = { companyId: string; storeId: string };

@Injectable()
export class CartItemMutationService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly cartQuery: CartQueryService,
    private readonly cartTotals: CartTotalsService,
    private readonly availability: InventoryAvailabilityService,
    private readonly bundleAvailability: BundleAvailabilityService,
    private readonly discountValidation: DiscountValidationService,
  ) {}

  /**
   * An online cart has no fixed location yet: checkout picks one once it
   * knows the customer's state (see pickOnlineOrigin), and gathers there
   * what it lacks from the other online locations (planHoldsAt). Tries
   * them warehouse first and returns the first that covers the line on
   * its own; failing that, the line passes when the online locations
   * cover it between them, and the first is returned.
   *
   * `stockAt` is where the line was found: that one location, or all of
   * them. A caller checking the line again must check it there, not at
   * `originId` alone, or a line spread over locations passes here and is
   * refused there.
   *
   * When they don't: with `limit`, the refusal says the most an order can
   * take of that variant (stockLimitError); otherwise the last refusal
   * is rethrown.
   */
  private async onlineOriginFor(
    companyId: string,
    storeId: string,
    check: (location: string | string[]) => Promise<unknown>,
    limit?: { variantId: string; inCart: number },
  ): Promise<{ originId: string; stockAt: string | string[] }> {
    const locationIds = await this.availability.getOnlineLocationIds(
      companyId,
      storeId,
    );
    if (!locationIds.length) {
      throw new BadRequestException(
        'This store is not taking online orders right now.',
      );
    }

    let refusal: unknown;
    for (const locationId of locationIds) {
      try {
        await check(locationId);
        return { originId: locationId, stockAt: locationId };
      } catch (err) {
        if (!(err instanceof BadRequestException)) throw err;
        refusal = err;
      }
    }
    // No one location covers it: the online locations together, with the
    // rest brought to wherever the order ships from.
    if (locationIds.length > 1) {
      try {
        await check(locationIds);
        return { originId: locationIds[0], stockAt: locationIds };
      } catch (err) {
        if (!(err instanceof BadRequestException)) throw err;
        refusal = err;
      }
    }
    if (limit) {
      const most = await this.availability.mostOneOrderCanTake(
        companyId,
        [limit.variantId],
        locationIds,
      );
      throw stockLimitError(most.get(limit.variantId) ?? 0, limit.inCart);
    }
    throw refusal;
  }

  async applyDiscountCode(
    companyId: string,
    storeId: string,
    cartId: string,
    code: string,
    ctx: { customerId?: string | null; guestToken?: string | null },
    user?: User,
    ip?: string,
  ) {
    const cart = await this.cartQuery.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );
    const items = await this.cartQuery.getCartItems(companyId, storeId, cartId);
    const subtotal = items.reduce(
      (sum, it) => sum + Number(it.lineTotal ?? 0),
      0,
    );

    const result = await this.discountValidation.validate(
      companyId,
      storeId,
      code,
      {
        cartId,
        subtotal,
        customerId: ctx.customerId ?? cart.customerId ?? null,
        guestToken: ctx.guestToken ?? cart.guestToken ?? null,
      },
    );

    if (!result.valid) {
      throw new BadRequestException(result.reason);
    }

    await this.discountValidation.reserveRedemption(
      companyId,
      storeId,
      result.discountCodeId,
      {
        cartId,
        customerId: ctx.customerId ?? cart.customerId ?? null,
        guestToken: ctx.guestToken ?? cart.guestToken ?? null,
        discountAmount: result.discountAmount,
      },
    );

    await this.db
      .update(carts)
      .set({
        appliedDiscountCodeId: result.discountCodeId,
        updatedAt: new Date(),
      })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    return this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'APPLY_DISCOUNT_CODE' },
    );
  }

  async removeDiscountCode(
    companyId: string,
    storeId: string,
    cartId: string,
    user?: User,
    ip?: string,
  ) {
    await this.discountValidation.releaseRedemption(cartId);

    await this.db
      .update(carts)
      .set({ appliedDiscountCodeId: null, updatedAt: new Date() })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    return this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'REMOVE_DISCOUNT_CODE' },
    );
  }

  async addItem(
    companyId: string,
    storeId: string,
    cartId: string,
    dto: AddCartItemInput,
    user?: User,
    ip?: string,
    lender?: SampleLender | null,
  ) {
    await this.cartQuery.getCartByIdOrThrow(companyId, storeId, cartId);

    const incomingQty = Number(dto.quantity ?? 0);
    if (!Number.isFinite(incomingQty) || incomingQty < 1) {
      throw new BadRequestException('Quantity must be >= 1');
    }

    // The shop's own product, else one it is showing as a sample. A sample's
    // price and stock are the lending shop's; checkout refuses the line.
    const found = await this.productOf(
      { companyId, storeId },
      lender,
      eq(products.slug, dto.slug),
    );
    if (!found) throw new BadRequestException('Product not found');
    const { product, owner } = found;
    const isSample = owner.storeId !== storeId;

    // fetch product/variant snapshot
    let variant: any = null;
    if (dto.variantId) {
      variant = await this.db.query.productVariants.findFirst({
        where: and(
          eq(productVariants.companyId, owner.companyId),
          eq(productVariants.id, dto.variantId),
        ),
      });
      if (!variant) throw new BadRequestException('Variant not found');
      if (variant.productId !== product.id) {
        throw new BadRequestException('Variant does not belong to product');
      }
    }

    if (product.productType === 'variable' && !dto.variantId) {
      throw new BadRequestException(
        'Variant is required for variable products',
      );
    }

    // A bundle is added with its picks (addBundleItem), never on its own.
    if (product.productType === 'bundle') {
      throw new BadRequestException(
        'Choose the items in this bundle before adding it',
      );
    }

    const name = variant?.title
      ? `${product.name} - ${variant.title}`
      : product.name;

    const sku = variant?.sku ?? null;

    const rawPrice = this.resolveVariantPrice(variant);
    if (rawPrice == null)
      throw new BadRequestException('Missing price for item');

    const unitPrice: Money = String(rawPrice);

    const cart = await this.cartQuery.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );

    // Build merge key (same logic as before)
    const mergeWhere = dto.variantId
      ? and(
          eq(cartItems.companyId, companyId),
          eq(cartItems.cartId, cartId),
          eq(cartItems.variantId, dto.variantId),
        )
      : and(
          eq(cartItems.companyId, companyId),
          eq(cartItems.cartId, cartId),
          eq(cartItems.productId, product.id),
          isNull(cartItems.variantId),
        );

    // ✅ FIX: compute desiredQty (existing + incoming)
    const existingRow = await this.db.query.cartItems.findFirst({
      where: mergeWhere as any,
    });
    const existingQty = Number(existingRow?.quantity ?? 0);
    const desiredQty = existingQty + incomingQty;

    // Resolve origin
    let originLocationId = cart.originInventoryLocationId;
    let stockAt: string | string[] | null = originLocationId;

    if (cart.channel === 'online') {
      ({ originId: originLocationId, stockAt } = await this.onlineOriginFor(
        owner.companyId,
        owner.storeId,
        async (locationId) => {
          if (!dto.variantId) return;
          await this.availability.assertAvailable(
            owner.companyId,
            locationId,
            dto.variantId,
            desiredQty,
          );
        },
        dto.variantId
          ? { variantId: dto.variantId, inCart: existingQty }
          : undefined,
      ));

      if (!isSample && !cart.originInventoryLocationId) {
        await this.db
          .update(carts)
          .set({ originInventoryLocationId: originLocationId })
          .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
          .execute();
      }
    }

    if (cart.channel === 'pos') {
      if (!originLocationId) {
        throw new BadRequestException('POS cart requires an origin location');
      }
      if (!dto.variantId) {
        throw new BadRequestException('POS cart requires a variantId');
      }
    }

    // Always check desiredQty where the stock was found: the till's
    // location, or for an online cart the location(s) onlineOriginFor
    // found it at.
    if (dto.variantId && stockAt) {
      await this.availability.assertAvailable(
        owner.companyId,
        stockAt,
        dto.variantId,
        desiredQty,
      );
    }

    const now = new Date();

    const updateExisting = async (tx: Writer) => {
      const updatedRows = await tx
        .update(cartItems)
        .set({
          name,
          sku,
          unitPrice,

          quantity: sql<number>`${cartItems.quantity} + ${incomingQty}`,

          lineSubtotal: sql`
            (${unitPrice}::numeric) *
            (${cartItems.quantity} + ${incomingQty})::numeric
          `,

          lineTotal: sql`
            (${unitPrice}::numeric) *
            (${cartItems.quantity} + ${incomingQty})::numeric
          `,

          updatedAt: now,
        })
        .where(mergeWhere)
        .returning({ id: cartItems.id })
        .execute();

      return updatedRows?.[0]?.id ?? null;
    };

    const insertNew = async (tx: Writer) => {
      const lineSubtotal = this.mulMoney(unitPrice, incomingQty);

      const inserted = await tx
        .insert(cartItems)
        .values({
          companyId,
          cartId,
          productId: product.id,
          variantId: dto.variantId ?? null,
          sku,
          name,
          quantity: incomingQty,
          unitPrice,
          lineSubtotal,
          lineDiscountTotal: '0',
          lineTaxTotal: '0',
          lineTotal: lineSubtotal,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: cartItems.id })
        .execute();

      return inserted?.[0]?.id ?? null;
    };

    let cartItemId: string | null = null;

    await this.db.transaction(async (tx) => {
      cartItemId = await updateExisting(tx);

      if (!cartItemId) {
        // Another request may have just added this line. The insert has a
        // savepoint of its own, so that failing leaves the transaction
        // usable and the quantity can go on the line that got there first.
        try {
          cartItemId = await tx.transaction((save) => insertNew(save));
        } catch (err: any) {
          if (this.isUniqueViolation(err)) {
            cartItemId = await updateExisting(tx);
          } else {
            throw err;
          }
        }
      }
    });

    await this.db
      .update(carts)
      .set({ lastActivityAt: new Date() })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    const updated = await this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'ADD_ITEM' },
    );

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip && cartItemId) {
      await this.auditService.logAction({
        action: 'upsert',
        entity: 'cart_item',
        entityId: cartItemId,
        userId: user.id,
        ipAddress: ip,
        details: 'Added item to cart (merge if existing)',
        changes: {
          companyId,
          cartId,
          cartItemId,
          productId: dto.productId,
          variantId: dto.variantId ?? null,
          quantityAdded: incomingQty,
          unitPrice,
        },
      });
    }

    return updated;
  }

  /**
   * Adds a "premium" mix-and-match bundle to the cart as ONE cart_items row:
   * productId = the bundle's own product, variantId = null, price = the
   * dynamic sum-of-selections-minus-discount, and the customer's chosen
   * component variants riding in `metadata.bundleSelections`. Deliberately
   * NOT separate rows per component — that would collide with the
   * (cart_id, variant_id) unique index if a component's variant is also a
   * standalone cart line, and existing subtotal/tax/shipping logic already
   * just sums `lineTotal`, so a single priced row needs no other changes.
   */
  async addBundleItem(
    companyId: string,
    storeId: string,
    cartId: string,
    dto: AddBundleItemInput,
    user?: User,
    ip?: string,
    lender?: SampleLender | null,
  ) {
    const cart = await this.cartQuery.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );

    const incomingQty = Number(dto.quantity ?? 0);
    if (!Number.isFinite(incomingQty) || incomingQty < 1) {
      throw new BadRequestException('Quantity must be >= 1');
    }

    const found = await this.productOf(
      { companyId, storeId },
      lender,
      eq(products.id, dto.bundleProductId),
    );
    if (!found) throw new BadRequestException('Bundle product not found');
    const { product: bundle, owner } = found;
    const isSample = owner.storeId !== storeId;
    if (bundle.productType !== 'bundle') {
      throw new BadRequestException('This product is not a bundle');
    }

    // A bundle product still has its own (single, price-less) variant row,
    // like every product does — using it here (instead of a null variantId)
    // means checkout's "every item needs a variantId" invariant and the
    // (cart_id, variant_id) unique index both keep working unchanged. The
    // real inventory effects come from `metadata.bundleSelections`, not
    // this variant.
    const bundleVariant = bundle.defaultVariantId
      ? await this.db.query.productVariants.findFirst({
          where: and(
            eq(productVariants.companyId, owner.companyId),
            eq(productVariants.id, bundle.defaultVariantId),
          ),
        })
      : await this.db.query.productVariants.findFirst({
          where: and(
            eq(productVariants.companyId, owner.companyId),
            eq(productVariants.productId, dto.bundleProductId),
          ),
        });
    if (!bundleVariant) {
      throw new BadRequestException('Bundle has no variant configured');
    }

    // The same bundle with the same picks adds to its row; different picks
    // (a grey sheet after a white one) get a row of their own, told apart
    // by metadata.bundleKey.
    const picksKey = await this.bundleAvailability
      .resolveSelections(owner.companyId, dto.bundleProductId, dto.selections)
      .then((r) => bundleSelectionKey(r.selections));
    const sameBundleRows = await this.db.query.cartItems.findMany({
      where: and(
        eq(cartItems.companyId, companyId),
        eq(cartItems.cartId, cartId),
        eq(cartItems.variantId, bundleVariant.id),
      ),
    });
    const existingRow =
      sameBundleRows.find((row) => {
        const meta = (row.metadata ?? {}) as Record<string, any>;
        const key =
          meta.bundleKey ??
          (Array.isArray(meta.bundleSelections)
            ? bundleSelectionKey(meta.bundleSelections)
            : null);
        return key === picksKey;
      }) ?? null;
    const existingQty = Number(existingRow?.quantity ?? 0);
    const desiredQty = existingQty + incomingQty;

    let originLocationId = cart.originInventoryLocationId;
    let stockAt: string | string[] | null = originLocationId;
    if (cart.channel === 'online') {
      ({ originId: originLocationId, stockAt } = await this.onlineOriginFor(
        owner.companyId,
        owner.storeId,
        (locationId) =>
          this.bundleAvailability.assertSelectionAvailable(
            owner.companyId,
            locationId,
            dto.bundleProductId,
            dto.selections,
            desiredQty,
          ),
      ));
      if (!isSample && !cart.originInventoryLocationId) {
        await this.db
          .update(carts)
          .set({ originInventoryLocationId: originLocationId })
          .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
          .execute();
      }
    }
    if (!originLocationId || !stockAt) {
      throw new BadRequestException('Cart has no origin location configured');
    }

    // Where onlineOriginFor found the picks: a box whose items sit in
    // different locations is gathered at checkout (planHoldsAt).
    const picks = await this.bundleAvailability.assertSelectionAvailable(
      owner.companyId,
      stockAt,
      dto.bundleProductId,
      dto.selections,
      desiredQty,
    );

    const unitPrice = String(
      await this.bundleAvailability.computeSelectionPrice(
        owner.companyId,
        dto.bundleProductId,
        dto.selections,
      ),
    );

    // A snapshot of each pick (the item chosen, its variant title, options,
    // SKU and units per bundle), so checkout can reserve the right stock
    // and the cart, order and invoice can say what's inside without a
    // re-fetch — the same "snapshot at time of action" convention used for
    // variantTitle/weightKg/image on normal cart items.
    const described = await this.bundleAvailability.describePicks(
      owner.companyId,
      picks,
    );

    const now = new Date();
    const metadata = {
      bundleKey: picksKey,
      bundleSelections: described.selections,
      bundleName: bundle.name,
    };

    let cartItemId: string | null = null;

    await this.db.transaction(async (tx) => {
      if (existingRow) {
        const updatedRows = await tx
          .update(cartItems)
          .set({
            name: bundle.name,
            unitPrice,
            quantity: sql<number>`${cartItems.quantity} + ${incomingQty}`,
            lineSubtotal: sql`(${unitPrice}::numeric) * (${cartItems.quantity} + ${incomingQty})::numeric`,
            lineTotal: sql`(${unitPrice}::numeric) * (${cartItems.quantity} + ${incomingQty})::numeric`,
            metadata,
            updatedAt: now,
          })
          .where(
            and(
              eq(cartItems.companyId, companyId),
              eq(cartItems.id, existingRow.id),
            ),
          )
          .returning({ id: cartItems.id })
          .execute();

        cartItemId = updatedRows?.[0]?.id ?? null;
      }

      if (!cartItemId) {
        const lineSubtotal = this.mulMoney(unitPrice, incomingQty);
        const inserted = await tx
          .insert(cartItems)
          .values({
            companyId,
            cartId,
            productId: dto.bundleProductId,
            variantId: bundleVariant.id,
            sku: null,
            name: bundle.name,
            quantity: incomingQty,
            unitPrice,
            lineSubtotal,
            lineDiscountTotal: '0',
            lineTaxTotal: '0',
            lineTotal: lineSubtotal,
            metadata,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: cartItems.id })
          .execute();
        cartItemId = inserted?.[0]?.id ?? null;
      }
    });

    await this.db
      .update(carts)
      .set({ lastActivityAt: new Date() })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    const updated = await this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'ADD_BUNDLE_ITEM' },
    );

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip && cartItemId) {
      await this.auditService.logAction({
        action: 'upsert',
        entity: 'cart_item',
        entityId: cartItemId,
        userId: user.id,
        ipAddress: ip,
        details: 'Added bundle to cart',
        changes: {
          companyId,
          cartId,
          cartItemId,
          bundleProductId: dto.bundleProductId,
          selections: picks,
          quantityAdded: incomingQty,
          unitPrice,
        },
      });
    }

    return updated;
  }

  async updateItemQuantity(
    companyId: string,
    storeId: string,
    cartId: string,
    cartItemId: string,
    dto: UpdateCartItemInput,
    user?: User,
    ip?: string,
  ) {
    const cart = await this.cartQuery.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );

    const existing = await this.db.query.cartItems.findFirst({
      where: and(
        eq(cartItems.companyId, companyId),
        eq(cartItems.id, cartItemId),
        eq(cartItems.cartId, cartId),
      ),
    });
    if (!existing) throw new NotFoundException('Cart item not found');
    if (!existing.variantId) {
      throw new BadRequestException('Cart item requires a variantId');
    }

    // A sample line is checked against the stock of the shop that lends it.
    const [owner] = await this.db
      .select({ companyId: products.companyId, storeId: products.storeId })
      .from(products)
      .where(eq(products.id, existing.productId))
      .limit(1)
      .execute();
    if (!owner) throw new NotFoundException('Product not found');
    const isSample = owner.storeId !== storeId;

    let originLocationId = cart.originInventoryLocationId;
    let stockAt: string | string[] | null = originLocationId;

    const bundleSelections = (existing.metadata as any)?.bundleSelections;

    if (cart.channel === 'online') {
      const variantId = existing.variantId;
      ({ originId: originLocationId, stockAt } = await this.onlineOriginFor(
        owner.companyId,
        owner.storeId,
        (locationId) =>
          Array.isArray(bundleSelections)
            ? this.bundleAvailability.assertSelectionAvailable(
                owner.companyId,
                locationId,
                existing.productId,
                bundleSelections,
                dto.quantity,
              )
            : this.availability.assertAvailable(
                owner.companyId,
                locationId,
                variantId,
                dto.quantity,
              ),
        Array.isArray(bundleSelections) ? undefined : { variantId, inCart: 0 },
      ));

      if (!isSample && !cart.originInventoryLocationId) {
        await this.db
          .update(carts)
          .set({
            originInventoryLocationId: originLocationId,
          })
          .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
          .execute();
      }
    }

    if (cart.channel === 'pos') {
      if (!originLocationId)
        throw new BadRequestException('POS cart requires an origin location');
    }

    if (stockAt && Array.isArray(bundleSelections)) {
      // Premium bundle row — its own variantId is just a price-less
      // placeholder (see addBundleItem), so the generic assertAvailable
      // would wrongly route into the legacy bundle_items check. Validate
      // against the real component selections instead.
      await this.bundleAvailability.assertSelectionAvailable(
        owner.companyId,
        stockAt,
        existing.productId,
        bundleSelections,
        dto.quantity,
      );
    } else if (stockAt) {
      await this.availability.assertAvailable(
        owner.companyId,
        stockAt,
        existing.variantId,
        dto.quantity, // final qty
      );
    }

    const newLineSubtotal = this.mulMoney(
      existing.unitPrice as Money,
      dto.quantity,
    );

    await this.db
      .update(cartItems)
      .set({
        quantity: dto.quantity,
        lineSubtotal: newLineSubtotal,
        lineTotal: newLineSubtotal,
        updatedAt: new Date(),
      })
      .where(eq(cartItems.id, cartItemId))
      .execute();

    await this.db
      .update(carts)
      .set({ lastActivityAt: new Date() })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    const updated = await this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'UPDATE_QTY' },
    );

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'cart_item',
        entityId: cartItemId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated cart item quantity',
        changes: {
          companyId,
          cartId,
          cartItemId,
          beforeQty: existing.quantity,
          afterQty: dto.quantity,
        },
      });
    }

    return updated;
  }

  async removeItem(
    companyId: string,
    storeId: string,
    cartId: string,
    cartItemId: string,
    user?: User,
    ip?: string,
  ) {
    await this.cartQuery.getCartByIdOrThrow(companyId, storeId, cartId);

    const existing = await this.db.query.cartItems.findFirst({
      where: and(
        eq(cartItems.companyId, companyId),
        eq(cartItems.id, cartItemId),
        eq(cartItems.cartId, cartId),
      ),
    });
    if (!existing) throw new NotFoundException('Cart item not found');

    await this.db
      .delete(cartItems)
      .where(
        and(eq(cartItems.companyId, companyId), eq(cartItems.id, cartItemId)),
      )
      .execute();

    await this.db
      .update(carts)
      .set({ lastActivityAt: new Date() })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    const updated = await this.cartTotals.recalculateTotals(
      companyId,
      storeId,
      cartId,
      user,
      ip,
      { reason: 'REMOVE_ITEM' },
    );

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'cart_item',
        entityId: cartItemId,
        userId: user.id,
        ipAddress: ip,
        details: 'Removed item from cart',
        changes: {
          companyId,
          cartId,
          cartItemId,
          removed: {
            productId: existing.productId,
            variantId: existing.variantId,
            quantity: existing.quantity,
          },
        },
      });
    }

    return updated;
  }

  /** The shop's own product, else the lending shop's, and whose it is. */
  private async productOf(
    shop: SampleLender,
    lender: SampleLender | null | undefined,
    which: SQL,
  ) {
    for (const owner of lender ? [shop, lender] : [shop]) {
      const [product] = await this.db
        .select()
        .from(products)
        .where(
          and(
            eq(products.companyId, owner.companyId),
            eq(products.storeId, owner.storeId),
            which,
          ),
        );
      if (product) return { product, owner };
    }
    return null;
  }

  private isUniqueViolation(err: any): boolean {
    return err?.code === '23505';
  }

  private resolveVariantPrice(variant: any): string | null {
    if (!variant) return null;

    const saleRaw = variant.salePrice ?? variant.sale_price ?? null;
    const regularRaw = variant.regularPrice ?? variant.regular_price ?? null;
    const priceRaw = variant.price ?? null;

    const sale =
      saleRaw != null && String(saleRaw) !== '' ? Number(saleRaw) : null;
    const regular =
      regularRaw != null && String(regularRaw) !== ''
        ? Number(regularRaw)
        : priceRaw != null && String(priceRaw) !== ''
          ? Number(priceRaw)
          : null;

    if (
      sale != null &&
      Number.isFinite(sale) &&
      regular != null &&
      sale < regular
    ) {
      return String(saleRaw);
    }

    if (regularRaw != null && String(regularRaw) !== '')
      return String(regularRaw);
    if (priceRaw != null && String(priceRaw) !== '') return String(priceRaw);
    return null;
  }

  private mulMoney(unit: Money, qty: number): Money {
    const x = Number(unit ?? '0');
    return (x * Number(qty ?? 0)).toFixed(2);
  }
}

/**
 * The online locations can't send the quantity asked for between them.
 * Says the most an order can take (online-stock.ts), so the shopper can
 * take that many or ask the shop for more; `max` carries the number for
 * the website.
 */
export function stockLimitError(most: number, inCart = 0): BadRequestException {
  const already =
    inCart > 0
      ? `, and ${inCart} ${inCart === 1 ? 'is' : 'are'} in your cart already`
      : '';
  return new BadRequestException({
    code: 'STOCK_LIMIT',
    message:
      most > 0 ? `Only ${most} available${already}.` : 'This is out of stock.',
    max: most,
  });
}
