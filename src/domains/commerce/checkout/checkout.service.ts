import {
  BadRequestException,
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  MethodNotAllowedException,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { resolveReceivedInto } from 'src/domains/finance/payment/payment-received-into';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  carts,
  pickupLocations,
  checkouts,
  checkoutItems,
  orders,
  orderItems,
  productImages,
  orderSeries,
  orderEvents,
  payments,
  taxes,
  products,
  productVariants,
  stores,
  discountCodes,
  inventoryLocations,
} from 'src/infrastructure/drizzle/schema'; // adjust barrel exports
import { photosOnly } from 'src/domains/catalog/utils/product-media';
import { CartService } from 'src/domains/commerce/cart/cart.service';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import {
  resolveShippingOptionPrice,
  ShippingOptionPricingFields,
  ShippingWeightTierRow,
  totalWeightGrams,
} from 'src/domains/fulfillment/shipping/pricing/shipping-option-pricing';
import { CreateCheckoutFromCartInput } from './input/create-checkout-from-cart.type';
import { SetCheckoutShippingInput } from './input/set-checkout-shipping.type';
import { SetCheckoutPickupInput } from './input/set-checkout-pickup.type';
import { ListCheckoutsInput } from './input/list-checkouts.type';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryAvailabilityService } from '../inventory/services/inventory-availability.service';
import { randomUUID } from 'crypto';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { CompleteCheckoutInput } from './input/complete-checkout.type';
import { PaymentMethodsService } from 'src/domains/finance/payment/services/payment-methods.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { normalizeGuestPhone } from 'src/domains/customers/guest-phone';
import { guestContactFromCheckout } from './helpers/guest-contact.helper';
import {
  buildWhatsAppCheckoutUrl,
  buildWhatsAppOrderMessage,
} from './helpers/whatsapp-message.helper';
import {
  bundleSelectionsOf,
  stockLinesOf,
} from 'src/domains/catalog/utils/bundle-selections';

// How long an unpaid order holds its stock before the reservation sweep
// releases it and cancels the order (see stockHoldExpiresAt). Card
// payments are all-or-nothing within minutes; a transfer or a WhatsApp
// conversation takes longer.
const CARD_HOLD_MS = 60 * 60 * 1000; // 60 minutes
const WHATSAPP_HOLD_MS = 48 * 60 * 60 * 1000; // 48 hours
const DEFAULT_BANK_TRANSFER_HOLD_HOURS = 48;

type Money = string;
type CheckoutRow = typeof checkouts.$inferSelect;
type CheckoutItemRow = typeof checkoutItems.$inferSelect & {
  image: string | null;
};

type CheckoutWithItems = CheckoutRow & { items: CheckoutItemRow[] };

export type StockShortfall = { variantId: string; quantity: number };

export type CompleteCheckoutOptions = {
  /**
   * The shopper has already paid by card and the order is being created from
   * that payment. The money has moved, so the order must exist even if the
   * checkout expired, the merchant's plan lapsed or stock ran out meanwhile.
   */
  paid?: {
    /** Runs inside the order's transaction, only when this call created the order. */
    onOrderCreated: (tx: any, order: any) => Promise<void>;
  };
};

// Card checkouts create their order once the provider confirms the money,
// not up front: Paystack, and Stripe (paying SalesCenta in another currency).
function isCardCheckout(dto: CompleteCheckoutInput | undefined) {
  return (
    dto?.paymentMethodType === 'gateway' &&
    (dto?.paymentProvider === 'paystack' || dto?.paymentProvider === 'stripe')
  );
}

/**
 * A sample belongs to the shop that lends it, so it is never sold here, not
 * even from a basket filled before this shop opened.
 */
export function refuseSamples(items: { name: string; isSample?: boolean }[]) {
  const samples = items.filter((it) => it.isSample).map((it) => it.name);
  if (samples.length)
    throw new ConflictException(
      `${samples.join(', ')} can't be bought: ${samples.length === 1 ? "it's a sample" : "they're samples"}. Remove ${samples.length === 1 ? 'it' : 'them'} to check out.`,
    );
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly cartService: CartService,
    private readonly stock: InventoryStockService,
    private readonly shippingOptions: ShippingOptionsService,
    private readonly invoiceService: InvoiceService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly companySettings: CompanySettingsService,
    private readonly adminCustomers: AdminCustomersService,
    private readonly availability: InventoryAvailabilityService,
  ) {}

  /**
   * Storefronts stay browsable after a merchant's subscription lapses —
   * a dead link on a salescenta.com subdomain punishes buyers who did
   * nothing wrong — but they stop taking money. Applied at both ends of
   * checkout: entering it (so a buyer is told before filling in details)
   * and completing it (so a checkout opened before the lapse can't be
   * completed after).
   */
  private async assertSubscriptionUsableOrThrow(companyId: string) {
    const sub = await this.subscriptions.getWithPlan(companyId);

    if (!isSubscriptionUsable(sub)) {
      throw new BadRequestException({
        code: 'STORE_NOT_ACCEPTING_ORDERS',
        message:
          'This store is not accepting orders at the moment. Please check back soon.',
      });
    }
  }

  /**
   * Is the store's default tax inclusive of the shown price?
   *
   * Decides whether a persisted taxTotal is already inside the subtotal
   * (inclusive — extracted for the receipt) or genuinely owed on top
   * (exclusive). Adding an inclusive tax to the total charges the
   * customer twice for the same VAT.
   */
  private async isTaxInclusive(
    companyId: string,
    storeId: string,
  ): Promise<boolean> {
    // Mirrors cart-totals exactly, including the ordering: with no tax
    // applying to the website, any taxTotal still sitting on the row is
    // stale, and treating it as inclusive would quietly subtract it from
    // the total. If the two picked different rows the total and the
    // inclusive flag would disagree, so this query must stay identical.
    const [tax] = await this.db
      .select({ isInclusive: taxes.isInclusive })
      .from(taxes)
      .where(
        and(
          eq(taxes.companyId, companyId),
          eq(taxes.storeId, storeId),
          eq(taxes.isActive, true),
          eq(taxes.applyToWebsite, true),
        ),
      )
      .orderBy(desc(taxes.isDefault), desc(taxes.createdAt))
      .limit(1)
      .execute();

    return !!tax?.isInclusive;
  }

  /** subtotal + shipping - discount, plus tax only when it is exclusive. */
  private totalWithTax(params: {
    subtotal: Money;
    shippingTotal: Money;
    taxTotal: Money;
    discountTotal: Money;
    taxIsInclusive: boolean;
  }): Money {
    const base = this.addMoney(params.subtotal, params.shippingTotal);
    const withTax = params.taxIsInclusive
      ? base
      : this.addMoney(base, params.taxTotal);
    return this.addMoney(withTax, (-Number(params.discountTotal)).toFixed(2));
  }

  private toMoney(v: any): Money {
    if (v == null || v === '') return '0';
    return String(v);
  }

  // orders.totalMinor/subtotalMinor were never populated at
  // checkout-completion time — only the major-unit columns — so they sat
  // at their schema default of 0 for every checkout-created order. That
  // silently defeated finalizeGatewayPaymentForOrder's amount checks
  // (guarded by `orderTotalMinor > 0`), for booking orders and regular
  // product orders alike. Same rounding convention already used
  // elsewhere in this file/orders.service.ts (Math.round(x * 100)).
  private toMinor(v: any): number {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
  }

  private addMoney(a: Money, b: Money): Money {
    return (Number(a ?? '0') + Number(b ?? '0')).toFixed(2);
  }

  /**
   * What a shipping option's price depends on for this checkout: the
   * order's total weight (from each snapshot line's weightKg), its item
   * total after discounts, and whether a free-shipping discount code is
   * applied.
   */
  private async shippingPricingContext(
    tx: any,
    companyId: string,
    checkout: Pick<
      CheckoutRow,
      'id' | 'subtotal' | 'discountTotal' | 'appliedDiscountCodeId'
    >,
  ) {
    const lines: Array<{ quantity: number; metadata: any }> = await tx
      .select({
        quantity: checkoutItems.quantity,
        metadata: checkoutItems.metadata,
      })
      .from(checkoutItems)
      .where(
        and(
          eq(checkoutItems.companyId, companyId),
          eq(checkoutItems.checkoutId, checkout.id),
        ),
      )
      .execute();

    const weightGrams = totalWeightGrams(
      lines.map((l) => ({
        quantity: l.quantity,
        weightKg: l.metadata?.weightKg ?? null,
      })),
    );

    const orderSubtotal = Math.max(
      0,
      Number(checkout.subtotal ?? 0) - Number(checkout.discountTotal ?? 0),
    );

    // A free_shipping code only zeroes the cart's own shippingTotal, which
    // is always 0 now that shipping is chosen at checkout — so without this
    // the code did nothing once the shopper picked an option.
    let freeShippingCode = false;
    if (checkout.appliedDiscountCodeId) {
      const [code] = await tx
        .select({ type: discountCodes.type })
        .from(discountCodes)
        .where(
          and(
            eq(discountCodes.companyId, companyId),
            eq(discountCodes.id, checkout.appliedDiscountCodeId),
          ),
        )
        .limit(1)
        .execute();
      freeShippingCode = code?.type === 'free_shipping';
    }

    return { totalWeightGrams: weightGrams, orderSubtotal, freeShippingCode };
  }

  private priceShippingOption(
    option: ShippingOptionPricingFields,
    tiers: ShippingWeightTierRow[],
    ctx: {
      totalWeightGrams: number;
      orderSubtotal: number;
      freeShippingCode: boolean;
    },
  ) {
    const resolved = resolveShippingOptionPrice(option, tiers, ctx);
    if (!resolved.available) return resolved;

    const freeReason: 'threshold' | 'discount_code' | null =
      resolved.freeByThreshold
        ? 'threshold'
        : ctx.freeShippingCode
          ? 'discount_code'
          : null;

    return {
      ...resolved,
      price: freeReason ? '0.00' : resolved.price,
      freeReason,
    };
  }

  /**
   * Re-prices the checkout's chosen shipping option against its current
   * items and totals. The cart-to-checkout resync paths copy the cart's
   * shippingTotal, which is always 0 now that shipping is picked at
   * checkout — so without this, changing a quantity or applying a
   * discount after choosing an option silently dropped the shipping
   * charge (and with weight bands or a free-shipping threshold, the price
   * would also go stale).
   *
   * If the option has since been deleted, deactivated, or no longer has
   * a weight band covering the order, the selection is cleared so the
   * shopper has to choose again rather than check out with a wrong price.
   */
  private async repriceSelectedShippingInTx(
    tx: any,
    companyId: string,
    checkoutId: string,
  ) {
    const [co] = await tx
      .select()
      .from(checkouts)
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();

    const optionId = co?.shippingQuote?.shippingOptionId;
    if (!co || co.deliveryMethodType !== 'shipping' || !optionId) return;

    const option = await this.shippingOptions
      .getById(optionId, companyId)
      .catch(() => null);

    let shippingTotal: Money = '0';
    let selection: Record<string, any> = {
      shippingMethodLabel: null,
      shippingQuote: null,
    };

    if (option?.isActive) {
      const tiers =
        (
          await this.shippingOptions.getTiersForOptions(
            companyId,
            [optionId],
            tx,
          )
        ).get(optionId) ?? [];
      const ctx = await this.shippingPricingContext(tx, companyId, co);
      const priced = this.priceShippingOption(option, tiers, ctx);

      if (priced.available) {
        shippingTotal = priced.price;
        selection = {
          shippingMethodLabel: option.name,
          shippingQuote: {
            ...(co.shippingQuote ?? {}),
            totalWeightGrams: ctx.totalWeightGrams,
            calc: option.pricingMode,
            tierId: priced.tierId,
            computedAt: new Date().toISOString(),
            rateSnapshot: {
              ...(co.shippingQuote?.rateSnapshot ?? {}),
              name: option.name,
              basePrice: priced.basePrice,
              freeReason: priced.freeReason,
            },
          },
        };
      }
    }

    const total = this.totalWithTax({
      subtotal: this.toMoney(co.subtotal),
      shippingTotal,
      taxTotal: this.toMoney(co.taxTotal),
      discountTotal: this.toMoney(co.discountTotal),
      taxIsInclusive: await this.isTaxInclusive(co.companyId, co.storeId),
    });

    await tx
      .update(checkouts)
      .set({ shippingTotal, total, ...selection, updatedAt: new Date() })
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();
  }

  // -----------------------
  // Create checkout from cart (idempotent)
  // -----------------------
  async createFromCart(
    companyId: string,
    storeId: string,
    cartId: string,
    dto: CreateCheckoutFromCartInput,
    user?: User,
    ip?: string,
    opts?: { tx?: any }, // ✅ NEW
  ) {
    await this.assertSubscriptionUsableOrThrow(companyId);

    const dbOrTx = opts?.tx ?? this.db;

    // return existing checkout for cart if present
    const existing = await dbOrTx.query.checkouts?.findFirst?.({
      where: and(
        eq(checkouts.companyId, companyId),
        eq(checkouts.cartId, cartId),
      ),
      // if you have multiple rows historically, you can add:
      // orderBy: (fields, { desc }) => [desc(fields.createdAt)],
    });

    // Helper: time-expired?
    const isTimeExpired = (row: any) => {
      const exp = row?.expiresAt ? new Date(row.expiresAt) : null;
      return !!exp && exp.getTime() < Date.now();
    };

    // ✅ OPTION B:
    // If checkout exists but is expired (by status OR time), we "renew" the SAME row:
    // - status -> open
    // - expiresAt -> +24h
    // - resnapshot items + totals from cart
    // (This is for the case where checkouts.cartId is UNIQUE and you cannot insert a new checkout.)
    if (existing) {
      // If it's locked or completed, keep old behavior
      if (existing.status === 'locked' || existing.status === 'completed') {
        return this.getCheckout(companyId, existing.id);
      }

      // ✅ Cancelled checkouts are also renewed here rather than reused as-is
      // — checkouts are 1:1 with carts (unique on companyId+cartId), so if we
      // didn't renew it, a cancelled checkout would keep coming back forever
      // for this cart (resnapshotted but still immutable) with no way for
      // the customer to check out again short of abandoning the cart.
      const expiredByStatus =
        existing.status === 'expired' || existing.status === 'cancelled';
      const expiredByTime = isTimeExpired(existing);

      // Load cart + items (used for both expired-renew and normal resnapshot)
      const cart = await this.cartService.getCartByIdOrThrow(
        companyId,
        storeId,
        cartId,
      );
      const items = await this.cartService.getCartItems(
        companyId,
        storeId,
        cartId,
      );
      refuseSamples(items);

      // If cart is empty, zero totals and keep checkout open
      if (!items.length) {
        await dbOrTx
          .update(checkouts)
          .set({
            status: 'open' as any,
            subtotal: '0',
            discountTotal: '0',
            taxTotal: '0',
            shippingTotal: '0',
            total: '0',

            // (optional) clear delivery selections
            deliveryMethodType: null as any,
            pickupLocationId: null,
            shippingAddress: null,
            shippingZoneId: null,
            selectedShippingRateId: null,
            shippingMethodLabel: null,
            shippingQuote: null,

            updatedAt: new Date(),
          })
          .where(
            and(
              eq(checkouts.companyId, companyId),
              eq(checkouts.id, existing.id),
            ),
          )
          .execute();

        // Also clear snapshot items (optional but recommended)
        if (opts?.tx) {
          await opts.tx
            .delete(checkoutItems)
            .where(
              and(
                eq(checkoutItems.companyId, companyId),
                eq(checkoutItems.checkoutId, existing.id),
              ),
            )
            .execute();
        } else {
          await this.db.transaction(async (tx) => {
            await tx
              .delete(checkoutItems)
              .where(
                and(
                  eq(checkoutItems.companyId, companyId),
                  eq(checkoutItems.checkoutId, existing.id),
                ),
              )
              .execute();
          });
        }

        return this.getCheckout(companyId, existing.id);
      }

      // ✅ Renew expired checkout row (status/time)
      if (expiredByStatus || expiredByTime) {
        const newExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

        // 1) "Renew" the checkout itself
        await dbOrTx
          .update(checkouts)
          .set({
            status: 'open' as any,
            expiresAt: newExpiresAt,
            updatedAt: new Date(),
          } as any)
          .where(
            and(
              eq(checkouts.companyId, companyId),
              eq(checkouts.id, existing.id),
            ),
          )
          .execute();

        // 2) Resnapshot items + totals in SAME TX (if provided) or in a new tx
        if (opts?.tx) {
          await this.resnapshotCheckoutItemsAndTotalsInTx(
            opts.tx,
            companyId,
            existing.id,
            cart,
            items,
          );
        } else {
          await this.db.transaction(async (tx) => {
            await this.resnapshotCheckoutItemsAndTotalsInTx(
              tx,
              companyId,
              existing.id,
              cart,
              items,
            );
          });
        }

        // 3) Side effects only when NOT inside tx
        if (!opts?.tx) {
          await this.cache.bumpCompanyVersion(companyId);

          if (user && ip) {
            await this.audit.logAction({
              action: 'update',
              entity: 'checkout',
              entityId: existing.id,
              userId: user.id,
              ipAddress: ip,
              details: 'Renewed expired checkout from cart',
              changes: {
                companyId,
                cartId,
                checkoutId: existing.id,
                expiresAt: newExpiresAt.toISOString(),
              },
            });
          }
        }

        return this.getCheckout(companyId, existing.id);
      }

      // ✅ Not expired => normal resnapshot and return
      if (opts?.tx) {
        await this.resnapshotCheckoutItemsAndTotalsInTx(
          opts.tx,
          companyId,
          existing.id,
          cart,
          items,
        );
      } else {
        await this.db.transaction(async (tx) => {
          await this.resnapshotCheckoutItemsAndTotalsInTx(
            tx,
            companyId,
            existing.id,
            cart,
            items,
          );
        });
      }

      return this.getCheckout(companyId, existing.id);
    }

    // -----------------------------
    // No checkout exists => create a new one
    // -----------------------------
    const cart = await this.cartService.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );
    const items = await this.cartService.getCartItems(
      companyId,
      storeId,
      cartId,
    );
    refuseSamples(items);
    if (!items.length) throw new BadRequestException('Cart has no items');

    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const [checkout] = await dbOrTx
      .insert(checkouts)
      .values({
        companyId,
        cartId: cart.id,
        storeId: (cart as any).storeId,
        status: 'open',
        channel: (dto.channel ?? (cart as any).channel ?? 'online') as any,
        currency: cart.currency ?? 'NGN',
        email: dto.email ?? null,
        originInventoryLocationId:
          dto.originInventoryLocationId ??
          (cart as any).originInventoryLocationId ??
          null,

        subtotal: this.toMoney(cart.subtotal),
        discountTotal: this.toMoney((cart as any).discountTotal),
        taxTotal: this.toMoney((cart as any).taxTotal),
        shippingTotal: this.toMoney(cart.shippingTotal),
        total: this.toMoney(cart.total),
        appliedDiscountCodeId: (cart as any).appliedDiscountCodeId ?? null,

        expiresAt,
      })
      .returning()
      .execute();

    await dbOrTx
      .insert(checkoutItems)
      .values(
        items.map((it) => ({
          companyId,
          checkoutId: checkout.id,
          productId: it.productId,
          variantId: it.variantId,
          sku: it.sku,
          name: it.name,
          quantity: Number(it.quantity ?? 0),
          unitPrice: it.unitPrice as any,
          lineTotal: it.lineTotal as any,
          metadata: {
            variantTitle: (it as any).variantTitle ?? null,
            weightKg: (it as any).weightKg ?? null,
            image: (it as any).image ?? null,
            bundleSelections: (it as any).metadata?.bundleSelections ?? null,
            bundleName: (it as any).metadata?.bundleName ?? null,
          },
        })),
      )
      .execute();

    // ✅ only bump cache + audit when NOT inside tx
    if (!opts?.tx) {
      await this.cache.bumpCompanyVersion(companyId);

      if (user && ip) {
        await this.audit.logAction({
          action: 'create',
          entity: 'checkout',
          entityId: checkout.id,
          userId: user.id,
          ipAddress: ip,
          details: 'Created checkout from cart',
          changes: { companyId, cartId, checkoutId: checkout.id },
        });
      }
    }

    return this.getCheckout(companyId, checkout.id);
  }

  // -----------------------
  // Sync checkout items/totals from cart
  // -----------------------
  async syncFromCart(
    companyId: string,
    checkoutId: string,
    user?: User,
    ip?: string,
  ) {
    const checkout = await this.db.query.checkouts.findFirst({
      where: and(
        eq(checkouts.companyId, companyId),
        eq(checkouts.id, checkoutId),
      ),
    });

    if (!checkout) throw new NotFoundException('Checkout not found');

    this.assertMutableStatusOrThrow(checkout);
    this.assertNotExpiredOrThrow(checkout);

    // Load cart + latest cart items
    const cart = await this.cartService.getCartByIdOrThrow(
      companyId,
      checkout.storeId as any,
      checkout.cartId as any,
    );

    const items = await this.cartService.getCartItems(
      companyId,
      checkout.storeId as any,
      checkout.cartId as any,
    );
    refuseSamples(items);

    await this.db.transaction(async (tx) => {
      // 1) Always clear checkout snapshot items
      await tx
        .delete(checkoutItems)
        .where(
          and(
            eq(checkoutItems.companyId, companyId),
            eq(checkoutItems.checkoutId, checkoutId),
          ),
        )
        .execute();

      // 2) If cart is empty, do NOT insert (Drizzle would throw).
      //    Zero totals and cancel (or keep open if you prefer).
      if (!items.length) {
        await tx
          .update(checkouts)
          .set({
            status: 'cancelled' as any, // ✅ recommended

            subtotal: '0',
            discountTotal: '0',
            taxTotal: '0',
            shippingTotal: '0',
            total: '0',

            // optional: clear delivery selections
            deliveryMethodType: '' as any,
            pickupLocationId: null,
            shippingAddress: null,
            shippingZoneId: null,
            selectedShippingRateId: null,
            shippingMethodLabel: null,
            shippingQuote: null,

            updatedAt: new Date(),
          })
          .where(
            and(
              eq(checkouts.companyId, companyId),
              eq(checkouts.id, checkoutId),
            ),
          )
          .execute();

        return;
      }

      // 3) Insert fresh snapshot items (only if non-empty)
      await tx
        .insert(checkoutItems)
        .values(
          items.map((it) => ({
            companyId,
            checkoutId,
            productId: it.productId,
            variantId: it.variantId,
            sku: it.sku,
            name: it.name,
            quantity: Number(it.quantity ?? 0),
            unitPrice: it.unitPrice as any,
            lineTotal: it.lineTotal as any,
            metadata: {
              variantTitle: (it as any).variantTitle ?? null,
              weightKg: (it as any).weightKg ?? null,
              image: (it as any).image ?? null,
              bundleSelections: (it as any).metadata?.bundleSelections ?? null,
              bundleName: (it as any).metadata?.bundleName ?? null,
            },
          })),
        )
        .execute();

      // 4) Update checkout totals from cart
      await tx
        .update(checkouts)
        .set({
          status: 'open' as any, // ensure it remains open if it was open
          subtotal: this.toMoney(cart.subtotal),
          discountTotal: this.toMoney((cart as any).discountTotal),
          taxTotal: this.toMoney((cart as any).taxTotal),
          shippingTotal: this.toMoney(cart.shippingTotal),
          total: this.toMoney(cart.total),
          appliedDiscountCodeId: (cart as any).appliedDiscountCodeId ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      // 5) The cart's shippingTotal copied above is always 0 (shipping is
      //    chosen here, not on the cart) — re-price the shopper's chosen
      //    option against the new items/discount instead.
      await this.repriceSelectedShippingInTx(tx, companyId, checkoutId);
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'checkout',
        entityId: checkoutId,
        userId: user.id,
        ipAddress: ip,
        details: 'Synced checkout from cart',
        changes: {
          companyId,
          checkoutId,
          cartId: checkout.cartId,
          itemCount: items.length,
        },
      });
    }

    return this.getCheckout(companyId, checkoutId);
  }

  // -----------------------
  // Get checkout
  // -----------------------
  async getCheckout(
    companyId: string,
    checkoutId: string,
  ): Promise<CheckoutWithItems> {
    const checkout = await this.db.query.checkouts.findFirst({
      where: and(
        eq(checkouts.companyId, companyId),
        eq(checkouts.id, checkoutId),
      ),
    });

    if (!checkout) throw new NotFoundException('Checkout not found');

    // Primary image per product: variant-level linkage (productVariants.imageId
    // or productImages.variantId) is frequently unpopulated in this schema, so
    // fall back to the product's lowest-`position` image.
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

    const rows = await this.db
      .select({
        item: checkoutItems,
        variantImageUrl: productImages.url,
        productImageUrl: primaryImages.url,
      })
      .from(checkoutItems)
      .leftJoin(
        productVariants,
        eq(productVariants.id, checkoutItems.variantId),
      )
      .leftJoin(productImages, eq(productImages.id, productVariants.imageId))
      .leftJoin(
        primaryImages,
        eq(primaryImages.productId, checkoutItems.productId),
      )
      .where(
        and(
          eq(checkoutItems.companyId, companyId),
          eq(checkoutItems.checkoutId, checkoutId),
        ),
      )
      .execute();

    const items: CheckoutItemRow[] = rows.map((r) => ({
      ...(r.item as any),
      image:
        r.variantImageUrl ??
        r.productImageUrl ??
        (r.item?.metadata?.image as any) ??
        null,
    }));

    return { ...(checkout as CheckoutRow), items };
  }

  // -----------------------
  // List checkouts
  // -----------------------
  async listCheckouts(companyId: string, q: ListCheckoutsInput) {
    const limit = Math.min(Number(q.limit ?? 50), 200);
    const offset = Number(q.offset ?? 0);

    const where = and(
      eq(checkouts.companyId, companyId),
      q.status ? eq(checkouts.status, q.status as any) : undefined,
      q.search
        ? or(
            ilike(checkouts.id, `%${q.search}%`),
            ilike(checkouts.cartId, `%${q.search}%`),
            ilike(checkouts.email, `%${q.search}%`),
          )
        : undefined,
    );

    // rows + count share filters but not results — run in parallel.
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(checkouts)
        .where(where as any)
        .orderBy(desc(checkouts.createdAt))
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(checkouts)
        .where(where as any)
        .execute(),
    ]);

    return { rows, count: Number(count ?? 0), limit, offset };
  }

  private assertNotExpiredOrThrow(row: any) {
    const exp = row?.expiresAt ? new Date(row.expiresAt) : null;
    if (exp && exp.getTime() < Date.now()) {
      throw new GoneException({
        message: 'Checkout has expired',
        checkoutId: row.id,
        cartId: row.cartId,
        expiresAt: row.expiresAt,
        action: 'RECREATE_CHECKOUT',
      });
    }
  }

  private assertMutableStatusOrThrow(row: any) {
    if (!row?.status) return;

    if (row.status === 'expired') {
      throw new GoneException({
        message: 'Checkout has expired',
        checkoutId: row.id,
        cartId: row.cartId,
        expiresAt: row.expiresAt ?? null,
        action: 'RECREATE_CHECKOUT',
      });
    }

    if (row.status === 'completed') {
      throw new MethodNotAllowedException({
        message: 'Checkout already completed',
        checkoutId: row.id,
        action: 'CHECKOUT_IMMUTABLE',
      });
    }

    if (row.status === 'cancelled') {
      throw new MethodNotAllowedException({
        message: 'Checkout is cancelled',
        checkoutId: row.id,
        action: 'CHECKOUT_IMMUTABLE',
      });
    }
  }

  // -----------------------
  // Set delivery method: SHIPPING
  // -----------------------
  /**
   * The shipping options a shopper can pick for this checkout, each priced
   * for it — weight band and free-shipping rules applied — so the list
   * shows what they will actually pay. Options with no weight band
   * covering the order are left out rather than shown at a wrong price.
   */
  async quoteShippingOptions(
    companyId: string,
    storeId: string,
    checkoutId: string,
    state?: string,
    countryCode?: string,
  ) {
    // Only what pricing needs — and named columns keep the row typed.
    const [checkout] = await this.db
      .select({
        id: checkouts.id,
        subtotal: checkouts.subtotal,
        discountTotal: checkouts.discountTotal,
        appliedDiscountCodeId: checkouts.appliedDiscountCodeId,
      })
      .from(checkouts)
      .where(
        and(
          eq(checkouts.companyId, companyId),
          eq(checkouts.storeId, storeId),
          eq(checkouts.id, checkoutId),
        ),
      )
      .limit(1)
      .execute();
    if (!checkout) throw new NotFoundException('Checkout not found');

    const options = await this.shippingOptions.listForState(
      companyId,
      storeId,
      state,
      countryCode,
    );
    const tiersByOption = await this.shippingOptions.getTiersForOptions(
      companyId,
      options.map((o) => o.id),
    );
    const ctx = await this.shippingPricingContext(this.db, companyId, checkout);

    return options.flatMap((option) => {
      const priced = this.priceShippingOption(
        option,
        tiersByOption.get(option.id) ?? [],
        ctx,
      );
      if (!priced.available) return [];
      return [
        {
          ...option,
          price: priced.price,
          basePrice: priced.basePrice,
          isFree: priced.freeReason !== null,
          freeReason: priced.freeReason,
        },
      ];
    });
  }

  async setShipping(
    companyId: string,
    checkoutId: string,
    dto: SetCheckoutShippingInput,
    user?: User,
    ip?: string,
  ) {
    const checkout = await this.getCheckout(companyId, checkoutId);
    this.assertMutableStatusOrThrow(checkout);

    // ---- Shipping Option (flat-list) path ----
    if (dto.shippingOptionId) {
      const option = await this.shippingOptions.getById(
        dto.shippingOptionId,
        companyId,
      );

      // A country-scoped option (countryCode set) must match the
      // customer's actual destination — without this check, any option
      // could be applied to any country's order regardless of what it was
      // configured for, since the client picks shippingOptionId directly.
      const destinationCountry = dto.countryCode?.toUpperCase?.();
      if (
        option.countryCode &&
        destinationCountry &&
        option.countryCode !== destinationCountry
      ) {
        throw new BadRequestException(
          'Selected shipping option is not available for this destination',
        );
      }

      if (!option.isActive) {
        throw new BadRequestException(
          'Selected shipping option is no longer available',
        );
      }

      const tiers =
        (
          await this.shippingOptions.getTiersForOptions(companyId, [option.id])
        ).get(option.id) ?? [];
      const pricingCtx = await this.shippingPricingContext(
        this.db,
        companyId,
        checkout,
      );
      const priced = this.priceShippingOption(option, tiers, pricingCtx);
      if (!priced.available) {
        throw new BadRequestException(
          "This shipping option doesn't cover your order's weight. Please choose another option.",
        );
      }

      const subtotal = this.toMoney(checkout.subtotal);
      const discountTotal = this.toMoney(checkout.discountTotal);
      const taxTotal = this.toMoney(checkout.taxTotal);
      const shippingTotal: Money = priced.price;
      const total = this.totalWithTax({
        subtotal,
        shippingTotal,
        taxTotal,
        discountTotal,
        taxIsInclusive: await this.isTaxInclusive(
          checkout.companyId,
          checkout.storeId,
        ),
      });

      await this.db
        .update(checkouts)
        .set({
          deliveryMethodType: 'shipping',
          pickupLocationId: null,
          shippingAddress: dto.shippingAddress,
          // The guest's email is often only captured here (in the shipping
          // form), not at checkout creation — persist it onto the
          // dedicated column too, since that's what order-confirmation
          // email lookups actually read (checkouts.email), not the
          // shippingAddress JSON blob.
          ...(dto.shippingAddress?.email
            ? { email: dto.shippingAddress.email }
            : {}),
          shippingZoneId: null,
          selectedShippingRateId: null,
          shippingMethodLabel: option.name,
          shippingTotal,
          total,
          shippingQuote: {
            countryCode: dto.countryCode?.toUpperCase?.() ?? dto.countryCode,
            state: dto.state ?? null,
            area: dto.area ?? null,
            totalWeightGrams: pricingCtx.totalWeightGrams,
            calc: option.pricingMode,
            tierId: priced.tierId,
            shippingOptionId: option.id,
            computedAt: new Date().toISOString(),
            rateSnapshot: {
              name: option.name,
              basePrice: priced.basePrice,
              freeReason: priced.freeReason,
            },
          },
          updatedAt: new Date(),
        })
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      await this.cache.bumpCompanyVersion(companyId);

      if (user && ip) {
        await this.audit.logAction({
          action: 'update',
          entity: 'checkout',
          entityId: checkoutId,
          userId: user.id,
          ipAddress: ip,
          details: 'Set checkout delivery method to shipping (option)',
          changes: {
            companyId,
            checkoutId,
            shippingOptionId: option.id,
            shippingTotal,
            total,
          },
        });
      }

      return this.getCheckout(companyId, checkoutId);
    }

    throw new BadRequestException('No shipping option selected');
  }

  // -----------------------
  // Set delivery method: PICKUP
  // -----------------------
  async setPickup(
    companyId: string,
    checkoutId: string,
    dto: SetCheckoutPickupInput,
    user?: User,
    ip?: string,
  ) {
    const checkout = await this.getCheckout(companyId, checkoutId);
    this.assertMutableStatusOrThrow(checkout);
    this.assertNotExpiredOrThrow(checkout);

    const pickup = await this.db.query.pickupLocations.findFirst({
      where: and(
        eq(pickupLocations.companyId, companyId),
        eq(pickupLocations.storeId, checkout.storeId),
        eq(pickupLocations.id, dto.pickupLocationId),
        eq(pickupLocations.isActive, true),
      ),
    });
    if (!pickup) throw new BadRequestException('Pickup location not found');

    const subtotal = this.toMoney(checkout.subtotal);
    const discountTotal = this.toMoney(checkout.discountTotal);
    const taxTotal = this.toMoney(checkout.taxTotal);

    const shippingTotal: Money = '0';
    const total = this.totalWithTax({
      subtotal,
      shippingTotal,
      taxTotal,
      discountTotal,
      taxIsInclusive: await this.isTaxInclusive(
        checkout.companyId,
        checkout.storeId,
      ),
    });

    await this.db
      .update(checkouts)
      .set({
        deliveryMethodType: 'pickup',
        pickupLocationId: dto.pickupLocationId,

        // shipping fields cleared
        shippingAddress: null,
        shippingZoneId: null,
        selectedShippingRateId: null,
        shippingMethodLabel: `Pickup - ${pickup.name}`,
        shippingQuote: {
          computedAt: new Date().toISOString(),
          rateSnapshot: { name: `Pickup - ${pickup.name}` },
        },

        billingAddress:
          dto.billingAddress ?? (checkout as any).billingAddress ?? null,

        // Same as setShipping — persist the contact email onto the
        // dedicated column, since order-confirmation email lookups read
        // checkouts.email directly, not the billingAddress JSON blob.
        ...(dto.billingAddress?.email
          ? { email: dto.billingAddress.email }
          : {}),

        shippingTotal,
        total,
        updatedAt: new Date(),
      })
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'checkout',
        entityId: checkoutId,
        userId: user.id,
        ipAddress: ip,
        details: 'Set checkout delivery method to pickup',
        changes: {
          companyId,
          checkoutId,
          pickupLocationId: dto.pickupLocationId,
          total,
        },
      });
    }

    return this.getCheckout(companyId, checkoutId);
  }

  // -----------------------
  // Lock checkout (optional step)
  // -----------------------
  async lock(
    companyId: string,
    checkoutId: string,
    user?: User,
    ip?: string,
    paymentMethodType?: string,
  ) {
    const checkout = await this.getCheckout(companyId, checkoutId);
    this.assertMutableStatusOrThrow(checkout);
    this.assertNotExpiredOrThrow(checkout);

    const isWhatsAppCheckout = paymentMethodType === 'whatsapp';

    // enforce required fields
    if (checkout.deliveryMethodType === 'shipping') {
      // WhatsApp only needs the delivery method decided — no detailed
      // address/shipping-rate requirement, matching complete()'s gate.
      if (!isWhatsAppCheckout) {
        if (!checkout.shippingAddress)
          throw new BadRequestException('Shipping address is required');
        const hasShippingOption = !!checkout.shippingQuote?.shippingOptionId;
        const hasShippingRate = !!checkout.selectedShippingRateId;
        const hasShippingLabel = !!checkout.shippingMethodLabel;
        if (!hasShippingOption && !hasShippingRate && !hasShippingLabel)
          throw new BadRequestException('Shipping rate is required');
      }
    }
    if (checkout.deliveryMethodType === 'pickup') {
      if (!checkout.pickupLocationId)
        throw new BadRequestException('Pickup location is required');
    }

    await this.db
      .update(checkouts)
      .set({ status: 'locked', updatedAt: new Date() })
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'checkout',
        entityId: checkoutId,
        userId: user.id,
        ipAddress: ip,
        details: 'Locked checkout',
        changes: { companyId, checkoutId },
      });
    }

    return this.getCheckout(companyId, checkoutId);
  }

  async generateOrderNumber(
    tx: any,
    companyId: string,
    storeId: string,
  ): Promise<string> {
    return this.generateOrderNumberWithPrefix(tx, companyId, storeId, 'ORD');
  }

  // Store-scoped via order_series — each store gets its own ORD-000001,
  // 000002, ... sequence instead of sharing one company-wide counter.
  private async generateOrderNumberWithPrefix(
    tx: any,
    companyId: string,
    storeId: string,
    prefix: string,
  ): Promise<string> {
    const [row] = await tx
      .insert(orderSeries)
      .values({
        id: randomUUID(),
        companyId,
        storeId,
        name: 'Default',
        prefix: `${prefix}-`,
        nextNumber: 1,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [orderSeries.companyId, orderSeries.storeId, orderSeries.name],
        set: {
          // next_number = next_number + 1
          nextNumber: sql`${orderSeries.nextNumber} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning({ nextNumber: orderSeries.nextNumber });

    const seq = Number(row.nextNumber);
    return `${prefix}-${String(seq).padStart(6, '0')}`;
  }

  // -----------------------
  // Expire checkout (admin/cron)
  // -----------------------
  /**
   * When an unpaid order's stock hold runs out — null for no deadline.
   * Card: 60 min. Bank transfer: the store's `holdHours` on its bank
   * transfer method (default 48, 0 = off). WhatsApp: 48h. Cash on
   * delivery has none: it's paid at the door, like Shopify, so the
   * merchant cancels it if it falls through.
   */
  private async stockHoldExpiresAt(
    companyId: string,
    storeId: string,
    paymentMethodType: string | null | undefined,
  ): Promise<Date | null> {
    const now = Date.now();
    switch (paymentMethodType) {
      case 'gateway':
        return new Date(now + CARD_HOLD_MS);
      case 'whatsapp':
        return new Date(now + WHATSAPP_HOLD_MS);
      case 'bank_transfer': {
        const methods = await this.paymentMethods.listStoreMethods(
          companyId,
          storeId,
        );
        const row = methods.find((r: any) => r.method === 'bank_transfer');
        const raw = (row?.config as any)?.holdHours;
        const hours =
          raw === undefined || raw === null
            ? DEFAULT_BANK_TRANSFER_HOLD_HOURS
            : Number(raw);
        if (!Number.isFinite(hours) || hours <= 0) return null;
        return new Date(now + hours * 60 * 60 * 1000);
      }
      default:
        return null;
    }
  }

  async expire(companyId: string, checkoutId: string) {
    await this.db
      .update(checkouts)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return { ok: true };
  }

  private isUniqueViolation(err: any) {
    return err?.code === '23505';
  }

  /**
   * Everything complete() would refuse, checked before a card payment takes
   * the shopper's money. Once Paystack confirms, the order is created
   * regardless (see CompleteCheckoutOptions.paid), so this is the last
   * point at which "no" is free.
   */
  async assertCardPayableInTx(tx: any, companyId: string, co: any) {
    this.assertMutableStatusOrThrow(co);
    this.assertNotExpiredOrThrow(co);
    await this.assertSubscriptionUsableOrThrow(companyId);
    this.assertDeliveryReady(co, false);

    const items = await tx
      .select()
      .from(checkoutItems)
      .where(
        and(
          eq(checkoutItems.companyId, companyId),
          eq(checkoutItems.checkoutId, co.id),
        ),
      )
      .execute();
    if (!items.length) throw new BadRequestException('Checkout has no items');

    const effects = await this.stockEffectsInTx(tx, companyId, items);
    const origin = await this.resolveOriginInTx(tx, companyId, co, effects);

    // Same plan, and sellable rule, the order's holds use when it's made:
    // the shipping location holds what it has, the rest is gathered.
    const { short } = await this.holdsForInTx(
      tx,
      companyId,
      co,
      origin,
      effects,
    );
    if (short.length > 0) {
      throw new BadRequestException({
        message: 'Some items in your cart are no longer in stock.',
        variantIds: short.map((s) => s.variantId),
      });
    }

    return { totalMinor: this.toMinor(co.total) };
  }

  /**
   * Where each line's stock is held. An online or pickup order holds what
   * its location has and the rest at the store's other online locations,
   * for the merchant to bring there (planHoldsAt); a till sale holds it
   * all at the till. `short` is what can't be held anywhere.
   */
  private async holdsForInTx(
    tx: any,
    companyId: string,
    co: CheckoutRow,
    origin: string,
    effects: StockShortfall[],
  ) {
    return this.availability.planHoldsAt(
      companyId,
      co.storeId,
      origin,
      effects,
      tx,
      { onlyOrigin: co.channel === 'pos' },
    );
  }

  // A paid order reports the lines it couldn't reserve instead of failing: the money has already moved.
  private async reserveStockInTx(
    tx: any,
    companyId: string,
    orderId: string,
    plan: {
      holds: { locationId: string; variantId: string; quantity: number }[];
      short: StockShortfall[];
    },
    expiresAt: Date | null,
    paid: boolean,
  ): Promise<StockShortfall[]> {
    if (plan.short.length > 0 && !paid) {
      throw new BadRequestException({
        message: 'Some items in your cart are no longer in stock.',
        variantIds: plan.short.map((s) => s.variantId),
      });
    }
    const shortfalls: StockShortfall[] = [...plan.short];
    for (const hold of plan.holds) {
      try {
        await this.stock.reserveInTx(
          tx,
          companyId,
          orderId,
          hold.locationId,
          hold.variantId,
          hold.quantity,
          expiresAt,
        );
      } catch (err) {
        // Insufficient stock throws before writing anything, so the transaction is still good.
        if (!paid || !(err instanceof BadRequestException)) throw err;
        shortfalls.push({ variantId: hold.variantId, quantity: hold.quantity });
      }
    }
    return shortfalls;
  }

  /**
   * For the order's history and the team: what has to be brought to where
   * the order ships from, by location. Null when it's all there.
   */
  private async gatherNoteInTx(
    tx: any,
    companyId: string,
    origin: string,
    holds: { locationId: string; variantId: string; quantity: number }[],
  ): Promise<string | null> {
    const away = holds.filter((h) => h.locationId !== origin);
    if (!away.length) return null;
    const locationIds = [
      ...new Set([origin, ...away.map((h) => h.locationId)]),
    ];
    const variantIds = [...new Set(away.map((h) => h.variantId))];
    const [places, items] = await Promise.all([
      tx
        .select({ id: inventoryLocations.id, name: inventoryLocations.name })
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.companyId, companyId),
            inArray(inventoryLocations.id, locationIds),
          ),
        )
        .execute(),
      tx
        .select({
          id: productVariants.id,
          product: products.name,
          variant: productVariants.title,
        })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(inArray(productVariants.id, variantIds))
        .execute(),
    ]);
    const placeName = new Map<string, string>(
      places.map((p: any) => [p.id, (p.name ?? '').trim() || 'a location']),
    );
    const itemName = new Map<string, string>(
      items.map((i: any) => [
        i.id,
        [
          i.product,
          i.variant && i.variant !== 'Default Title' ? i.variant : null,
        ]
          .filter(Boolean)
          .join(' – '),
      ]),
    );
    const byPlace = new Map<string, string[]>();
    for (const h of away) {
      const list = byPlace.get(h.locationId) ?? [];
      list.push(`${itemName.get(h.variantId) ?? 'an item'} × ${h.quantity}`);
      byPlace.set(h.locationId, list);
    }
    const parts = [...byPlace].map(
      ([id, list]) =>
        `from ${placeName.get(id) ?? 'a location'}: ${list.join(', ')}`,
    );
    return `To send from ${placeName.get(origin) ?? 'the shipping location'}, bring ${parts.join('; ')}.`;
  }

  private assertDeliveryReady(co: CheckoutRow, isWhatsAppCheckout: boolean) {
    if (co.deliveryMethodType === 'shipping') {
      // WhatsApp checkout only needs the delivery method decided (per the
      // "no detailed address fields" simplification) — it doesn't reconcile
      // a shipping fee/address against an online payment, so neither a
      // full shipping address nor a priced shipping option is required
      // the way they are for gateway/bank/cash orders.
      if (!isWhatsAppCheckout) {
        if (!co.shippingAddress)
          throw new BadRequestException('Shipping address is required');
        const hasShippingOption = !!(co.shippingQuote as any)?.shippingOptionId;
        const hasShippingRate = !!co.selectedShippingRateId;
        const hasShippingLabel = !!co.shippingMethodLabel;
        if (!hasShippingOption && !hasShippingRate && !hasShippingLabel)
          throw new BadRequestException('Shipping rate is required');
      }
    } else if (co.deliveryMethodType === 'pickup') {
      if (!co.pickupLocationId)
        throw new BadRequestException('Pickup location is required');
    } else {
      throw new BadRequestException('Invalid delivery method');
    }
  }

  // Where the stock leaves from: the pickup point's inventory location; for
  // an online delivery, the best online location for the customer's state
  // (see pickOnlineOrigin); otherwise the checkout's own origin.
  private async resolveOriginInTx(
    tx: any,
    companyId: string,
    co: CheckoutRow,
    effects: StockShortfall[],
  ): Promise<string> {
    let origin = (co.originInventoryLocationId as any) ?? null;

    if (co.deliveryMethodType !== 'pickup' && co.channel !== 'pos') {
      const choice = await this.availability.pickOnlineOrigin(
        companyId,
        co.storeId,
        effects,
        (co.shippingAddress as any)?.state ?? null,
        tx,
      );
      if (choice) origin = choice.locationId;
    }

    if (co.deliveryMethodType === 'pickup') {
      const pickup = await tx.query.pickupLocations.findFirst({
        where: and(
          eq(pickupLocations.companyId, companyId),
          eq(pickupLocations.id, co.pickupLocationId as any),
          eq(pickupLocations.isActive, true),
        ),
      });

      if (!pickup) throw new BadRequestException('Pickup location not found');
      if (!pickup.inventoryLocationId) {
        throw new BadRequestException(
          'Pickup location missing inventoryLocationId',
        );
      }

      origin = pickup.inventoryLocationId as any;
    }

    if (!origin) {
      throw new BadRequestException(
        'Checkout missing originInventoryLocationId',
      );
    }

    return origin;
  }

  // The stock each checkout line actually moves: bundles expand into their component variants.
  private async stockEffectsInTx(
    tx: any,
    companyId: string,
    items: (typeof checkoutItems.$inferSelect)[],
  ): Promise<StockShortfall[]> {
    for (const it of items) {
      if (!it.variantId) {
        throw new BadRequestException('All checkout items must have variantId');
      }
    }

    // A bundle line moves the variants picked for it (metadata
    // .bundleSelections, each carrying its per-bundle-unit quantity,
    // captured at add-to-cart time); its own variant is a placeholder with
    // no stock. order_items below still records the bundle line itself.
    const rawItems = items
      .map((it) => ({
        variantId: it.variantId as string,
        quantity: Number(it.quantity ?? 0),
        metadata: (it as any).metadata,
      }))
      .filter((it) => it.quantity > 0);

    const typeRows = rawItems.length
      ? await tx
          .select({
            variantId: productVariants.id,
            productType: products.productType,
          })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(
            and(
              eq(productVariants.companyId, companyId),
              inArray(
                productVariants.id,
                rawItems.map((it) => it.variantId),
              ),
            ),
          )
          .execute()
      : [];
    const bundleVariantIds = new Set(
      typeRows
        .filter((r) => r.productType === 'bundle')
        .map((r) => r.variantId),
    );

    for (const it of rawItems) {
      if (bundleVariantIds.has(it.variantId) && !bundleSelectionsOf(it)) {
        throw new BadRequestException(
          'A bundle in this order has no items picked. Remove it and add it again.',
        );
      }
    }

    const stockEffectItems = stockLinesOf(rawItems);
    return stockEffectItems;
  }

  // -----------------------
  // Complete checkout -> create order + commit inventory
  // -----------------------
  async complete(
    companyId: string,
    checkoutId: string,
    dto: CompleteCheckoutInput,
    user?: User,
    ip?: string,
    options: CompleteCheckoutOptions = {},
  ) {
    if (!options.paid && isCardCheckout(dto)) {
      throw new BadRequestException(
        'Card payments start from the checkout; the order is created once the payment is confirmed.',
      );
    }

    if (!options.paid) await this.assertSubscriptionUsableOrThrow(companyId);

    const created = await this.db.transaction(async (tx) => {
      // 1) Lock checkout
      const [co] = await tx
        .select()
        .from(checkouts)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .for('update')
        .execute();

      if (!co) throw new NotFoundException('Checkout not found');
      // A paid checkout may since have expired or completed from another confirmation; the cart pointer below settles which.
      if (!options.paid) {
        this.assertMutableStatusOrThrow(co);
        this.assertNotExpiredOrThrow(co);
      }

      // 2) Lock cart
      const [cart] = await tx
        .select()
        .from(carts)
        .where(and(eq(carts.companyId, companyId), eq(carts.id, co.cartId)))
        .for('update')
        .execute();

      if (!cart) throw new BadRequestException('Cart not found');

      // ✅ Idempotency fast-path: cart already has an order pointer
      if ((cart as any).convertedOrderId) {
        const [existingOrder] = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.id, (cart as any).convertedOrderId),
            ),
          )
          .execute();

        if (existingOrder) return existingOrder;
        throw new BadRequestException('Cart is converted but order is missing');
      }

      // (optional fallback if you still use status)
      if ((cart as any).status === 'converted') {
        const [existingByCart] = await tx
          .select()
          .from(orders)
          .where(
            and(eq(orders.companyId, companyId), eq(orders.cartId, co.cartId)),
          )
          .execute();

        if (existingByCart) return existingByCart;
        throw new BadRequestException('Cart already converted');
      }

      // 3) Load checkout items
      const items = await tx
        .select()
        .from(checkoutItems)
        .where(
          and(
            eq(checkoutItems.companyId, companyId),
            eq(checkoutItems.checkoutId, checkoutId),
          ),
        )
        .execute();

      if (!items.length) throw new BadRequestException('Checkout has no items');

      // 4) Enforce delivery selections
      this.assertDeliveryReady(co, dto?.paymentMethodType === 'whatsapp');

      // 5) Determine origin (tight pickup rules; online orders by address)
      const stockEffectItems = await this.stockEffectsInTx(
        tx,
        companyId,
        items,
      );
      const origin = await this.resolveOriginInTx(
        tx,
        companyId,
        co,
        stockEffectItems,
      );

      const paymentMethodType = dto?.paymentMethodType;
      const paymentProvider = dto?.paymentProvider ?? null;

      if (!paymentMethodType) {
        throw new BadRequestException('Payment method is required');
      }

      if (paymentMethodType === 'gateway' && !paymentProvider) {
        throw new BadRequestException('Payment provider is required');
      }

      const isWhatsAppCheckout = paymentMethodType === 'whatsapp';

      if (isWhatsAppCheckout && (!dto?.customerName || !dto?.customerPhone)) {
        throw new BadRequestException(
          'Name and phone are required for WhatsApp checkout',
        );
      }

      // WhatsApp checkout is its own channel, regardless of what the
      // checkout record was created with — the merchant needs to see these
      // orders tagged distinctly (pending_whatsapp status + whatsapp
      // channel badge), same as other online orders reserve stock rather
      // than deduct it immediately.
      const channel = isWhatsAppCheckout
        ? 'whatsapp'
        : ((co.channel as any) ?? 'online');

      await tx
        .update(checkouts)
        .set({
          paymentMethodType: paymentMethodType as any,
          paymentProvider: paymentProvider as any,
          updatedAt: new Date(),
        } as any)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      // For WhatsApp checkout, resolve the merchant's number up front —
      // fail fast if it's not configured/enabled rather than creating an
      // order we can't hand off anywhere.
      let whatsappMerchantNumber: string | null = null;
      let storeName = 'the store';

      if (isWhatsAppCheckout) {
        const methods = await this.paymentMethods.listStoreMethods(
          companyId,
          co.storeId,
        );
        const whatsappRow = methods.find(
          (r: any) => r.method === 'whatsapp' && r.isEnabled,
        );
        whatsappMerchantNumber =
          (whatsappRow?.config as any)?.phoneNumber ?? null;

        if (!whatsappMerchantNumber) {
          throw new BadRequestException(
            'WhatsApp checkout is not available for this store',
          );
        }

        const [store] = await tx
          .select({ name: stores.name })
          .from(stores)
          .where(
            and(eq(stores.companyId, companyId), eq(stores.id, co.storeId)),
          )
          .limit(1)
          .execute();

        storeName = store?.name ?? storeName;
      }

      // A guest's WhatsApp details used to live only in the merchant's chat; keep them as a customer and as the order's contact.
      let customerId: string | null = (cart as any).customerId ?? null;
      let whatsappContact: Record<string, string> | null = null;
      let whatsappPhone: string | null = null;

      if (isWhatsAppCheckout) {
        const name = dto.customerName!.trim();
        whatsappPhone = normalizeGuestPhone(dto.customerPhone!).e164;
        const [firstName, ...rest] = name.split(/\s+/);
        whatsappContact = {
          firstName,
          ...(rest.length ? { lastName: rest.join(' ') } : {}),
          phone: whatsappPhone,
          ...(co.email ? { email: co.email } : {}),
        };

        if (!customerId) {
          const customer =
            await this.adminCustomers.findOrCreateForGuestCheckout(
              tx,
              companyId,
              co.storeId,
              { name, phone: whatsappPhone, email: co.email ?? null },
            );
          customerId = customer.id;
        }
      }

      // A guest's online order keeps a customer too, matched on email the
      // way a booking's is, so a repeat guest builds up a history and shows
      // in the customer list. In a savepoint: a customer that can't be
      // saved never costs the order, which for a card is already paid.
      if (!customerId && channel === 'online') {
        const contact = guestContactFromCheckout(co);
        if (contact) {
          customerId = await tx
            .transaction((sp) =>
              this.adminCustomers.findOrCreateByEmailInTx(
                sp,
                companyId,
                co.storeId,
                contact,
              ),
            )
            .then((customer) => customer.id)
            .catch((err) => {
              this.logger.error(
                `Could not keep the guest as a customer for checkout ${co.id}`,
                err instanceof Error ? err.stack : String(err),
              );
              return null;
            });
        }
      }

      // 6) Create order first (so we have orderId for reservations)
      let orderRow: any;
      let didCreateOrder = false;
      const orderNumber = isWhatsAppCheckout
        ? await this.generateOrderNumberWithPrefix(
            tx,
            companyId,
            co.storeId,
            'SC',
          )
        : await this.generateOrderNumber(tx, companyId, co.storeId);

      try {
        const [order] = await tx
          .insert(orders)
          .values({
            companyId,
            orderNumber,
            storeId: co.storeId,
            checkoutId: co.id,
            cartId: co.cartId,

            status: isWhatsAppCheckout
              ? 'pending_whatsapp'
              : channel === 'online'
                ? 'pending_payment'
                : 'paid',
            channel: channel as any,
            soldAtTill: channel === 'pos',
            currency: co.currency,

            customerId,

            deliveryMethodType: co.deliveryMethodType as any,
            pickupLocationId: co.pickupLocationId ?? null,
            shippingZoneId: co.shippingZoneId ?? null,
            selectedShippingRateId: co.selectedShippingRateId ?? null,
            shippingMethodLabel: co.shippingMethodLabel ?? null,
            shippingQuote: co.shippingQuote ?? null,

            shippingAddress: co.shippingAddress ?? null,
            // The admin order page falls back from billing to shipping, so only fill the gap when neither was collected.
            billingAddress:
              co.billingAddress ??
              (co.shippingAddress ? null : whatsappContact),

            originInventoryLocationId: origin,

            subtotal: this.toMoney(co.subtotal),
            discountTotal: this.toMoney(co.discountTotal),
            taxTotal: this.toMoney(co.taxTotal),
            shippingTotal: this.toMoney(co.shippingTotal),
            total: this.toMoney(co.total),

            subtotalMinor: this.toMinor(co.subtotal),
            discountTotalMinor: this.toMinor(co.discountTotal),
            taxTotalMinor: this.toMinor(co.taxTotal),
            shippingTotalMinor: this.toMinor(co.shippingTotal),
            totalMinor: this.toMinor(co.total),

            paymentMethodType: paymentMethodType as any,
            paymentProvider: paymentProvider as any,
          } as any)
          .returning()
          .execute();

        orderRow = order;
        didCreateOrder = true;
      } catch (err: any) {
        if (!this.isUniqueViolation(err)) throw err;

        const [existingByCheckout] = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.checkoutId, checkoutId as any),
            ),
          )
          .execute();

        if (existingByCheckout) {
          orderRow = existingByCheckout;
        } else {
          const [existingByCart] = await tx
            .select()
            .from(orders)
            .where(
              and(
                eq(orders.companyId, companyId),
                eq(orders.cartId, co.cartId),
              ),
            )
            .execute();

          if (existingByCart) orderRow = existingByCart;
          else throw err;
        }
      }

      // ✅ 6.1) Order event (created) — only if this request created it
      if (didCreateOrder) {
        await tx.insert(orderEvents).values({
          companyId,
          orderId: orderRow.id,
          type: 'created',
          fromStatus: null,
          toStatus: orderRow.status,
          actorUserId: user?.id ?? null,
          ipAddress: ip ?? null,
          message: 'Order created from checkout completion',
          meta: {
            checkoutId: co.id,
            cartId: co.cartId,
            channel: co.channel ?? null,
            deliveryMethodType: co.deliveryMethodType ?? null,
            originInventoryLocationId: origin ?? null,
          },
        });
      }

      // 7) Inventory commit AFTER order exists
      const holdsStock = channel === 'online' || isWhatsAppCheckout;
      // Only an unpaid order's hold runs out; a paid one keeps its stock.
      const holdExpiresAt =
        holdsStock && !options.paid
          ? await this.stockHoldExpiresAt(
              companyId,
              co.storeId,
              paymentMethodType,
            )
          : null;

      const plan = holdsStock
        ? await this.holdsForInTx(tx, companyId, co, origin, stockEffectItems)
        : null;
      const shortfalls = plan
        ? await this.reserveStockInTx(
            tx,
            companyId,
            orderRow.id,
            plan,
            holdExpiresAt,
            !!options.paid,
          )
        : [];

      // Lines held at other locations: the team brings them to where the
      // order ships from (merchants move stock to fill orders).
      if (plan && didCreateOrder) {
        const gather = await this.gatherNoteInTx(
          tx,
          companyId,
          origin,
          plan.holds,
        );
        if (gather) {
          await tx.insert(orderEvents).values({
            companyId,
            orderId: orderRow.id,
            type: 'stock_to_gather',
            actorUserId: null,
            message: gather,
            meta: {
              originInventoryLocationId: origin,
              holds: plan.holds.filter((h) => h.locationId !== origin),
            },
          });
        }
      }

      for (const effect of stockEffectItems) {
        if (!holdsStock) {
          if ((this.stock as any).deductAvailableInTx) {
            await (this.stock as any).deductAvailableInTx(
              tx,
              companyId,
              origin,
              effect.variantId,
              effect.quantity,
            );
          } else {
            await this.stock.fulfillFromReservationInTx(
              tx,
              companyId,
              origin,
              effect.variantId,
              effect.quantity,
            );
          }
        }
      }

      // 8) Insert order items (idempotent)
      const existingOrderItems = await tx
        .select({ id: orderItems.id })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderRow.id),
          ),
        )
        .limit(1)
        .execute();

      if (existingOrderItems.length === 0) {
        // Cost is snapshotted onto the line here, so a later restock at a
        // different price cannot rewrite the margin on this order. Cart
        // items do not carry it, so it is read once for the whole order
        // rather than per line.
        const variantIds = items
          .map((it) => it.variantId)
          .filter((id): id is string => !!id);

        const costByVariant = new Map<string, string | null>();
        if (variantIds.length) {
          const costRows = await tx
            .select({
              id: productVariants.id,
              costPrice: productVariants.costPrice,
            })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.companyId, companyId),
                inArray(productVariants.id, variantIds),
              ),
            )
            .execute();

          for (const r of costRows) costByVariant.set(r.id, r.costPrice);
        }

        await tx
          .insert(orderItems)
          .values(
            items.map((it) => ({
              companyId,
              orderId: orderRow.id,
              productId: it.productId,
              variantId: it.variantId,
              sku: it.sku,
              name: it.name,
              quantity: it.quantity,
              unitPrice: it.unitPrice as any,
              lineTotal: it.lineTotal as any,
              // Null when the variant has no cost set — the line then has
              // no margin, rather than a margin of 100%.
              unitCost: (it.variantId
                ? (costByVariant.get(it.variantId) ?? null)
                : null) as any,
              metadata: it.metadata as any,
              attributes: it.attributes as any,
            })),
          )
          .execute();
      }

      // 8.5) Invoice is optional for online checkout
      // Create/issue only for non-online, non-WhatsApp channels (e.g.
      // POS/offline) — WhatsApp orders aren't paid yet, so nothing to
      // invoice until a merchant records payment manually — and only when
      // the Invoicing plugin is on.
      let invoice: any = null;

      if (
        channel !== 'online' &&
        !isWhatsAppCheckout &&
        (await this.companySettings.isPluginEnabled(companyId, 'invoicing'))
      ) {
        invoice = await this.invoiceService.createDraftFromOrder(
          {
            orderId: orderRow.id,
            storeId: (orderRow as any).storeId ?? null,
            currency: orderRow.currency,
            type: 'invoice',
          } as any,
          companyId,
          { tx },
        );

        invoice = await this.invoiceService.issueInvoice(
          invoice.id,
          {
            storeId: (orderRow as any).storeId ?? null,
            seriesName: 'POS',
            dueAt: null,
          } as any,
          companyId,
          user?.id,
          { tx },
        );
      }

      // 8.6) Create payment record for the order (idempotent)
      // Online:
      // - gateway => pending
      // - bank_transfer => pending
      // - cash => pending/handled later if you allow online cash selection
      //
      // Non-online:
      // - create a paid/succeeded record if needed for POS bookkeeping
      //
      // WhatsApp: no payment record at all yet — nothing has been paid,
      // the merchant confirms manually later via record-payment, which
      // creates its own payment row at that point.
      let paymentRow: any = null;

      // idempotency should be anchored to orderId, not invoiceId
      const [existingPayment] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.companyId, companyId),
            eq(payments.orderId, orderRow.id),
          ),
        )
        .limit(1)
        .execute();

      if (!existingPayment && !isWhatsAppCheckout) {
        const amountMinor = Math.round(Number(orderRow.total ?? 0) * 100);

        const method =
          paymentMethodType === 'gateway'
            ? 'gateway'
            : (paymentMethodType as any);

        const status = channel === 'online' ? 'pending' : 'succeeded';

        const now = new Date();

        // Transfers default to the checkout account, the one the customer
        // is shown; card to the store's POS machine account.
        const bankAccountId = await resolveReceivedInto(tx, {
          companyId,
          storeId: (orderRow as any).storeId ?? null,
          method,
        });

        const [p] = await tx
          .insert(payments)
          .values({
            companyId,
            storeId: (orderRow as any).storeId ?? null,
            orderId: orderRow.id,
            invoiceId: invoice?.id ?? null,
            method,
            bankAccountId,
            provider: paymentProvider ?? null,
            status,
            currency: orderRow.currency,
            amountMinor,
            reference: orderRow.orderNumber ?? null,
            providerRef: null,
            providerEventId: null,
            receivedAt: channel === 'online' ? null : now,
            confirmedAt: channel === 'online' ? null : now,
            createdByUserId: user?.id ?? null,
            confirmedByUserId: channel === 'online' ? null : (user?.id ?? null),
            meta: {
              checkoutId,
              orderId: orderRow.id,
              orderNumber: orderRow.orderNumber,
              channel,
            },
            createdAt: now,
          } as any)
          .returning()
          .execute();

        paymentRow = p;
      } else {
        paymentRow = existingPayment;
      }

      // 9) Mark cart converted with pointer
      await tx
        .update(carts)
        .set({
          status: 'converted' as any,
          convertedOrderId: orderRow.id,
          updatedAt: new Date(),
        } as any)
        .where(and(eq(carts.companyId, companyId), eq(carts.id, co.cartId)))
        .execute();

      // 10) Mark checkout completed
      await tx
        .update(checkouts)
        .set({ status: 'completed', updatedAt: new Date() })
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      if (didCreateOrder && options.paid) {
        await options.paid.onOrderCreated(tx, orderRow);
      }

      let whatsappUrl: string | null = null;
      if (isWhatsAppCheckout && whatsappMerchantNumber) {
        const firstItem = items[0];
        let firstItemImageUrl: string | null = null;

        if (firstItem) {
          const [variantImage] = firstItem.variantId
            ? await tx
                .select({ url: productImages.url })
                .from(productVariants)
                .leftJoin(
                  productImages,
                  eq(productImages.id, productVariants.imageId),
                )
                .where(
                  and(
                    eq(productVariants.companyId, companyId),
                    eq(productVariants.id, firstItem.variantId),
                  ),
                )
                .limit(1)
                .execute()
            : [];

          firstItemImageUrl = variantImage?.url ?? null;

          if (!firstItemImageUrl && firstItem.productId) {
            const [productImage] = await tx
              .select({ url: productImages.url })
              .from(productImages)
              .where(
                and(
                  eq(productImages.companyId, companyId),
                  eq(productImages.productId, firstItem.productId),
                  photosOnly(productImages.mimeType),
                ),
              )
              .orderBy(productImages.position)
              .limit(1)
              .execute();

            firstItemImageUrl = productImage?.url ?? null;
          }
        }

        const message = buildWhatsAppOrderMessage({
          storeName,
          reference: orderRow.orderNumber,
          items: items.map((it) => ({
            name: it.name,
            quantity: Number(it.quantity ?? 0),
            unitPrice: Number(it.unitPrice ?? 0),
          })),
          imageUrl: firstItemImageUrl,
          total: Number(orderRow.total ?? 0),
          currency: orderRow.currency,
          customerName: dto.customerName,
          customerPhone: whatsappPhone,
        });
        whatsappUrl = buildWhatsAppCheckoutUrl(whatsappMerchantNumber, message);
      }

      return {
        ...orderRow,
        invoice,
        payment: paymentRow,
        whatsappUrl,
        shortfalls,
      };
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'order',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Completed checkout -> created order',
        changes: { companyId, checkoutId, orderId: created.id },
      });
    }

    const items = await this.db
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, created.id),
        ),
      )
      .execute();

    return {
      ...created,
      items,
      invoice: created.invoice ?? null,
      payment: created.payment ?? null,
    };
  }

  async refreshCheckout(
    companyId: string,
    checkoutId: string,
    storeId: string,
    dto?: Partial<{
      // keep this minimal — optional overrides if you want
      deliveryMethodType: 'shipping' | 'pickup';
      pickupLocationId: string | null;
      shippingAddress: any | null;
      billingAddress: any | null;
      originInventoryLocationId: string | null;
    }>,
  ) {
    const result = await this.db.transaction(async (tx) => {
      // 1) Load old checkout (lock so concurrent refresh/complete doesn't race)
      const [old] = await tx
        .select()
        .from(checkouts)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .for('update')
        .execute();

      if (!old) throw new NotFoundException('Checkout not found');

      // If already completed, don't refresh
      if ((old as any).status === 'completed') {
        throw new BadRequestException('Checkout already completed');
      }

      // 2) Lock cart
      const [cart] = await tx
        .select()
        .from(carts)
        .where(
          and(
            eq(carts.companyId, companyId),
            eq(carts.id, (old as any).cartId),
          ),
        )
        .for('update')
        .execute();

      if (!cart) throw new BadRequestException('Cart not found');

      // Don’t refresh if converted
      if (
        (cart as any).convertedOrderId ||
        (cart as any).status === 'converted'
      ) {
        throw new BadRequestException('Cart already converted');
      }

      // 3) Ensure checkout still has items (optional guard)
      // If you prefer: remove this check and let createFromCart resnapshot from cart.
      const hasAnyItem = await tx
        .select({ id: checkoutItems.id })
        .from(checkoutItems)
        .where(
          and(
            eq(checkoutItems.companyId, companyId),
            eq(checkoutItems.checkoutId, checkoutId as any),
          ),
        )
        .limit(1)
        .execute();

      if (hasAnyItem.length === 0) {
        throw new BadRequestException('Checkout has no items');
      }

      // 4) Expiry check
      const exp = (old as any).expiresAt
        ? new Date((old as any).expiresAt)
        : null;
      const isExpired = !!exp && exp.getTime() < Date.now();

      if (!isExpired) {
        // ✅ idempotent refresh: do nothing if still valid
        return {
          refreshed: false,
          checkoutId: (old as any).id,
          cartId: (old as any).cartId,
          expiresAt: (old as any).expiresAt ?? null,
        };
      }

      // 5) Mark old checkout as expired (useful for debugging + history)
      await tx
        .update(checkouts)
        .set({ status: 'expired' as any, updatedAt: new Date() } as any)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      // 6) Create a NEW checkout from the same cart
      // ✅ IMPORTANT: call your existing createFromCart, but pass the tx (so no nested tx).
      // This assumes you've refactored createFromCart to accept opts?: { tx?: any }
      const newCheckout = await this.createFromCart(
        companyId,
        storeId,
        (old as any).cartId,
        {
          channel: (old as any).channel ?? 'online',
          currency: (old as any).currency ?? 'NGN',
          originInventoryLocationId:
            dto?.originInventoryLocationId ??
            (old as any).originInventoryLocationId ??
            (cart as any).originInventoryLocationId ??
            null,

          // Optional: carry delivery selections forward (or let user reselect)
          deliveryMethodType:
            dto?.deliveryMethodType ?? (old as any).deliveryMethodType ?? null,
          pickupLocationId:
            dto?.pickupLocationId ?? (old as any).pickupLocationId ?? null,
          shippingAddress:
            dto?.shippingAddress ?? (old as any).shippingAddress ?? null,
          billingAddress:
            dto?.billingAddress ?? (old as any).billingAddress ?? null,

          // include whatever CreateCheckoutFromCartInput expects in your codebase:
          email: (old as any).email ?? null,
        } as any,
        undefined,
        undefined,
        { tx }, // ✅ pass tx
      );

      return {
        refreshed: true,
        checkoutId: (newCheckout as any).id,
        cartId: (old as any).cartId,
        previousCheckoutId: (old as any).id,
        expiresAt: (newCheckout as any).expiresAt ?? null,
      };
    });

    return result;
  }

  private async resnapshotCheckoutItemsAndTotalsInTx(
    tx: any,
    companyId: string,
    checkoutId: string,
    cart: any,
    items: any[],
  ) {
    // 1) remove old snapshot items
    await tx
      .delete(checkoutItems)
      .where(
        and(
          eq(checkoutItems.companyId, companyId),
          eq(checkoutItems.checkoutId, checkoutId),
        ),
      )
      .execute();

    // 2) cart empty => zero totals + clear delivery fields
    if (!items.length) {
      await tx
        .update(checkouts)
        .set({
          status: 'open' as any,
          subtotal: '0',
          discountTotal: '0',
          taxTotal: '0',
          shippingTotal: '0',
          total: '0',

          deliveryMethodType: null as any,
          pickupLocationId: null,
          shippingAddress: null,
          shippingZoneId: null,
          selectedShippingRateId: null,
          shippingMethodLabel: null,
          shippingQuote: null,

          updatedAt: new Date(),
        } as any)
        .where(
          and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
        )
        .execute();

      return;
    }

    // 3) insert new snapshot items
    await tx
      .insert(checkoutItems)
      .values(
        items.map((it) => ({
          companyId,
          checkoutId,
          productId: it.productId,
          variantId: it.variantId,
          sku: it.sku,
          name: it.name,
          quantity: Number(it.quantity ?? 0),
          unitPrice: it.unitPrice as any,
          lineTotal: it.lineTotal as any,
          metadata: {
            variantTitle: (it as any).variantTitle ?? null,
            weightKg: (it as any).weightKg ?? null,
            image: (it as any).image ?? null,
            bundleSelections: (it as any).metadata?.bundleSelections ?? null,
            bundleName: (it as any).metadata?.bundleName ?? null,
          },
        })),
      )
      .execute();

    // 4) update totals
    // ✅ Also re-sync originInventoryLocationId from the cart. A checkout can
    // be created before the cart's own origin resolution has caught up
    // (e.g. right after the first item is added), which would otherwise
    // freeze a null origin on the checkout row forever — this function is
    // only ever called for 'open'/'expired' checkouts (locked/completed
    // checkouts return earlier), so it's always safe to take the cart's
    // latest resolved value here.
    await tx
      .update(checkouts)
      .set({
        subtotal: this.toMoney(cart.subtotal),
        discountTotal: this.toMoney((cart as any).discountTotal),
        taxTotal: this.toMoney((cart as any).taxTotal),
        shippingTotal: this.toMoney(cart.shippingTotal),
        total: this.toMoney(cart.total),
        originInventoryLocationId:
          (cart as any).originInventoryLocationId ?? null,
        updatedAt: new Date(),
      } as any)
      .where(
        and(eq(checkouts.companyId, companyId), eq(checkouts.id, checkoutId)),
      )
      .execute();

    // 5) Same as syncFromCart: re-price the chosen shipping option rather
    //    than keep the cart's always-0 shippingTotal.
    await this.repriceSelectedShippingInTx(tx, companyId, checkoutId);
  }
}
