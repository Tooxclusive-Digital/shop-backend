// cart-totals.service.ts
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';

import {
  carts,
  inventoryItems,
  inventoryLocations,
  shippingRateTiers,
  shippingRates,
  shippingZoneLocations,
  shippingZones,
  taxes,
} from 'src/infrastructure/drizzle/schema';

import { CartQueryService } from './cart-query.service';
import { InventoryAvailabilityService } from '../../inventory/services/inventory-availability.service';
import { DiscountValidationService } from '../../discounts/services/discount-validation.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';

type Money = string;
type WeightValue = string | number | null;

@Injectable()
export class CartTotalsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cartQuery: CartQueryService,
    private readonly auditService: AuditLogService,
    private readonly inventoryAvailability: InventoryAvailabilityService,
    private readonly discountValidation: DiscountValidationService,
    private readonly invoiceTotals: InvoiceTotalsService,
  ) {}

  // -----------------------------
  // MOVED: recalculateTotals (unchanged)
  // -----------------------------
  async recalculateTotals(
    companyId: string,
    storeId: string,
    cartId: string,
    user?: User,
    ip?: string,
    meta?: Record<string, any>,
  ) {
    const cart = await this.cartQuery.getCartByIdOrThrow(
      companyId,
      storeId,
      cartId,
    );
    const items = await this.cartQuery.getCartItems(companyId, storeId, cartId);

    let resolvedOriginLocationId: string | null = null;

    if (cart.channel === 'pos' && cart.originInventoryLocationId) {
      resolvedOriginLocationId = cart.originInventoryLocationId;
    } else {
      // Premium (mix-and-match) bundle rows carry their real, already-
      // resolved component variants in metadata.bundleSelections — flatten
      // those directly instead of routing through expandBundleItems, which
      // only knows the legacy fixed-variant `bundle_items` table and would
      // otherwise silently drop these rows (0 components found there).
      const locationInputItems = items.flatMap((it) => {
        const bundleSelections = (it as any).metadata?.bundleSelections;
        if (Array.isArray(bundleSelections) && bundleSelections.length) {
          return bundleSelections
            .filter((sel: any) => sel?.variantId)
            .map((sel: any) => ({
              variantId: sel.variantId as string,
              quantity: Number(sel.quantity ?? 1) * Number(it.quantity ?? 0),
            }));
        }
        return [
          {
            variantId: it.variantId ?? null,
            quantity: Number(it.quantity ?? 0),
          },
        ];
      });

      resolvedOriginLocationId = await this.resolveOriginInventoryLocationId(
        companyId,
        locationInputItems,
      );
    }

    const originChanged =
      (cart.originInventoryLocationId ?? null) !==
      (resolvedOriginLocationId ?? null);

    if (originChanged) {
      await this.db
        .update(carts)
        .set({
          originInventoryLocationId: resolvedOriginLocationId,
          updatedAt: new Date(),
        })
        .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
        .execute();
    }

    const subtotal = items.reduce(
      (sum, it) => this.addMoney(sum, it.lineTotal as Money),
      '0',
    );

    let shippingTotal = await this.computeShippingTotal(companyId, cart, items);

    let discountTotal: Money = '0';

    if (cart.appliedDiscountCodeId) {
      const revalidation = await this.discountValidation.revalidateById(
        companyId,
        storeId,
        cart.appliedDiscountCodeId,
        {
          cartId,
          subtotal: Number(subtotal),
          customerId: cart.customerId ?? null,
          guestToken: cart.guestToken ?? null,
        },
      );

      if (revalidation.valid) {
        if (revalidation.type === 'free_shipping') {
          shippingTotal = '0';
        } else {
          discountTotal = revalidation.discountAmount.toFixed(2);
        }
      } else {
        // Code no longer valid (expired, limit hit, etc.) — clear it so the
        // cart doesn't silently keep charging without the discount applied.
        await this.discountValidation.releaseRedemption(cartId);
        await this.db
          .update(carts)
          .set({ appliedDiscountCodeId: null })
          .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
          .execute();
      }
    }

    const { taxTotal, taxIsInclusive } = await this.computeTaxTotal(
      companyId,
      storeId,
      items,
    );

    // Inclusive tax is already inside subtotal — it is the portion of the
    // shown price that IS tax, extracted for the receipt, not an amount
    // owed on top. Adding it would charge the customer twice for the same
    // VAT. Exclusive tax genuinely is additional.
    const total = this.addMoney(
      taxIsInclusive
        ? this.addMoney(subtotal, shippingTotal)
        : this.addMoney(this.addMoney(subtotal, shippingTotal), taxTotal),
      this.negMoney(discountTotal),
    );

    const before = {
      subtotal: cart.subtotal,
      discountTotal: cart.discountTotal,
      taxTotal: cart.taxTotal,
      shippingTotal: cart.shippingTotal,
      total: cart.total,
      originInventoryLocationId: cart.originInventoryLocationId ?? null,
    };

    await this.db
      .update(carts)
      .set({
        subtotal,
        discountTotal,
        taxTotal,
        shippingTotal,
        total,
        totalsBreakdown: {
          meta: {
            ...(meta ?? {}),
            originInventoryLocationId: resolvedOriginLocationId ?? null,
            originSource: 'inventory_items_single_location',
          },
          computedAt: new Date().toISOString(),
          subtotal,
          shippingTotal,
          discountTotal,
          taxTotal,
        },
        updatedAt: new Date(),
      })
      .where(and(eq(carts.companyId, companyId), eq(carts.id, cartId)))
      .execute();

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'cart',
        entityId: cartId,
        userId: user.id,
        ipAddress: ip,
        details: 'Recalculated cart totals',
        changes: {
          companyId,
          cartId,
          before,
          after: {
            subtotal,
            discountTotal,
            taxTotal,
            shippingTotal,
            total,
            originInventoryLocationId: resolvedOriginLocationId ?? null,
          },
          meta: meta ?? null,
        },
      });
    }

    return this.cartQuery.getCart(companyId, storeId, cartId);
  }

  // -----------------------------
  // MOVED: computeShippingTotal (unchanged)
  // -----------------------------
  /**
   * Tax on the cart's items, at the store's active default rate.
   *
   * Previously hardcoded to '0', so a merchant who set a default VAT had
   * it applied at the till (POS) and silently ignored on every online
   * order — their storefront revenue was under-taxed and the two channels
   * could never reconcile.
   *
   * Deliberately store-level only, with no per-product rate. A tax rate
   * changes by law, not by product, and pinning one to a product means a
   * future rate change silently does not apply to it. Per-line exemptions
   * belong on manual orders and quotes, where a person is making a
   * judgement about one sale — not on the catalogue.
   *
   * Shipping is excluded, matching what POS does.
   */
  private async computeTaxTotal(
    companyId: string,
    storeId: string,
    items: Array<{ lineTotal?: unknown }>,
  ): Promise<{ taxTotal: Money; taxIsInclusive: boolean }> {
    if (!items.length) return { taxTotal: '0', taxIsInclusive: false };

    // Selected by applyToWebsite, not isDefault. Those are two different
    // questions — which tax, and whether it reaches the storefront — and
    // tying them together meant a merchant could not keep one tax online
    // and another for manual orders only.
    //
    // eq(true) rather than a truthiness check: the column is nullable and
    // null means "not decided", which must read as off. A store that has
    // never opted in keeps charging nothing.
    const [tax] = await this.db
      .select({
        rateBps: taxes.rateBps,
        isInclusive: taxes.isInclusive,
      })
      .from(taxes)
      .where(
        and(
          eq(taxes.companyId, companyId),
          eq(taxes.storeId, storeId),
          eq(taxes.isActive, true),
          eq(taxes.applyToWebsite, true),
        ),
      )
      // A tie is possible if two rows are flagged for the website; the
      // default wins, then the newest, so the pick is at least stable
      // rather than whatever the planner returns first.
      .orderBy(desc(taxes.isDefault), desc(taxes.createdAt))
      .limit(1)
      .execute();

    if (!tax || tax.rateBps <= 0) {
      return { taxTotal: '0', taxIsInclusive: false };
    }

    let taxMinor = 0;

    for (const item of items) {
      // Shared with invoices and quotes rather than reimplemented — the
      // inclusive-vs-exclusive maths and its rounding are exactly where a
      // second copy would drift.
      const { taxMinor: lineTax } = this.invoiceTotals.calcLine({
        quantity: 1,
        unitPriceMinor: Math.round(Number(item.lineTotal ?? 0) * 100),
        tax: {
          taxRateBps: tax.rateBps,
          taxInclusive: tax.isInclusive,
          taxExempt: false,
        },
      });

      taxMinor += lineTax;
    }

    return {
      taxTotal: (taxMinor / 100).toFixed(2) as Money,
      // Reported back so the caller knows whether this is additional or
      // already counted — the whole difference between the two modes.
      taxIsInclusive: tax.isInclusive,
    };
  }

  private async computeShippingTotal(
    companyId: string,
    cart: any,
    items: Array<{ quantity: number; weightKg: WeightValue }>,
  ): Promise<Money> {
    if (!cart.selectedShippingRateId) return '0';

    const rate = await this.db.query.shippingRates.findFirst({
      where: and(
        eq(shippingRates.companyId, companyId),
        eq(shippingRates.id, cart.selectedShippingRateId),
        eq(shippingRates.isActive, true),
      ),
    });

    if (!rate) return '0';

    const calc = (rate.calc as string) ?? 'flat';

    if (calc === 'flat') {
      return (rate.flatAmount as Money) ?? '0';
    }

    if (calc === 'weight') {
      const totalWeightGrams = items.reduce((sum, it) => {
        const kg = it.weightKg == null ? 0 : Number(it.weightKg);
        const grams = Number.isFinite(kg) ? Math.round(kg * 1000) : 0;
        return sum + grams * Number(it.quantity ?? 0);
      }, 0);

      const tiers = await this.db
        .select()
        .from(shippingRateTiers)
        .where(
          and(
            eq(shippingRateTiers.companyId, companyId),
            eq(shippingRateTiers.rateId, rate.id),
          ),
        )
        .orderBy(desc(shippingRateTiers.priority))
        .execute();

      const tier = tiers.find((t) => {
        const min = t.minWeightGrams ?? null;
        const max = t.maxWeightGrams ?? null;
        if (min === null || max === null) return false;
        return totalWeightGrams >= min && totalWeightGrams <= max;
      });

      return (tier?.amount as Money) ?? '0';
    }

    return '0';
  }

  // -----------------------------
  // MOVED: assertHasWarehouse (unchanged)
  // -----------------------------
  private async assertHasWarehouse(companyId: string) {
    const row = await this.db.query.inventoryLocations.findFirst({
      where: and(
        eq(inventoryLocations.companyId, companyId),
        eq(inventoryLocations.type, 'warehouse'),
        eq(inventoryLocations.isActive, true),
      ),
    });

    if (!row) {
      throw new BadRequestException(
        'No warehouse configured. Please create an active warehouse location to fulfill online orders.',
      );
    }
  }

  // -----------------------------
  // MOVED: getWarehouseLocationId (unchanged)
  // -----------------------------
  private async getWarehouseLocationId(companyId: string, storeId: string) {
    const warehouse = await this.db.query.inventoryLocations.findFirst({
      where: and(
        eq(inventoryLocations.companyId, companyId),
        eq(inventoryLocations.storeId, storeId),
        eq(inventoryLocations.type, 'warehouse'),
      ),
    });
    if (!warehouse)
      throw new BadRequestException('Warehouse location not configured');
    return warehouse.id;
  }

  // -----------------------------
  // MOVED: resolveOriginInventoryLocationId (unchanged)
  // -----------------------------
  private async resolveOriginInventoryLocationId(
    companyId: string,
    items: Array<{ variantId: string | null; quantity: number }>,
  ): Promise<string | null> {
    const missingVariant = items.some((it) => !it.variantId);
    if (missingVariant) return null;

    // ✅ A bundle's own variant carries no inventory row — expand it into
    // its components first, or no location would ever appear to "stock" it.
    const expandedItems = await this.inventoryAvailability.expandBundleItems(
      companyId,
      items.map((it) => ({
        variantId: it.variantId!,
        quantity: Number(it.quantity ?? 0),
      })),
    );

    const requiredQtyByVariant = new Map<string, number>();
    for (const it of expandedItems) {
      requiredQtyByVariant.set(
        it.variantId,
        (requiredQtyByVariant.get(it.variantId) ?? 0) + it.quantity,
      );
    }

    const variantIds = Array.from(requiredQtyByVariant.keys());
    if (variantIds.length === 0) return null;

    await this.assertHasWarehouse(companyId);

    const rows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        locationId: inventoryItems.locationId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .innerJoin(
        inventoryLocations,
        eq(inventoryLocations.id, inventoryItems.locationId),
      )
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, variantIds),

          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.type, 'warehouse'),
          eq(inventoryLocations.isActive, true),
        ),
      )
      .execute();

    if (rows.length === 0) return null;

    const sellableByLocation = new Map<string, Map<string, number>>();
    for (const r of rows) {
      const sellable =
        Number(r.available ?? 0) -
        Number(r.reserved ?? 0) -
        Number(r.safetyStock ?? 0);

      const locMap =
        sellableByLocation.get(r.locationId) ?? new Map<string, number>();

      locMap.set(r.variantId, Math.max(locMap.get(r.variantId) ?? 0, sellable));
      sellableByLocation.set(r.locationId, locMap);
    }

    let bestLocationId: string | null = null;
    let bestScore = -Infinity;

    for (const [locationId, locMap] of sellableByLocation.entries()) {
      let ok = true;
      let score = 0;

      for (const [variantId, requiredQty] of requiredQtyByVariant.entries()) {
        const sellable = locMap.get(variantId) ?? 0;
        if (sellable < requiredQty) {
          ok = false;
          break;
        }
        score += sellable - requiredQty;
      }

      if (ok && score > bestScore) {
        bestScore = score;
        bestLocationId = locationId;
      }
    }

    return bestLocationId;
  }

  // -----------------------------
  // MOVED: resolveZone / rates helpers (unchanged)
  // -----------------------------
  private async resolveZone(
    companyId: string,
    countryCode: string,
    state?: string,
    area?: string,
  ) {
    const rows = await this.db
      .select({
        zoneId: shippingZoneLocations.zoneId,
        priority: shippingZones.priority,
      })
      .from(shippingZoneLocations)
      .leftJoin(
        shippingZones,
        eq(shippingZones.id, shippingZoneLocations.zoneId),
      )
      .where(
        and(
          eq(shippingZoneLocations.companyId, companyId),
          eq(shippingZoneLocations.countryCode, countryCode),
          ...(state ? [eq(shippingZoneLocations.regionCode, state)] : []),
          ...(area ? [eq(shippingZoneLocations.area, area)] : []),
          eq(shippingZones.isActive, true),
        ),
      )
      .orderBy(desc(shippingZones.priority))
      .execute();

    if (rows.length > 0) {
      return await this.db.query.shippingZones.findFirst({
        where: eq(shippingZones.id, rows[0].zoneId),
      });
    }

    if (area) return this.resolveZone(companyId, countryCode, state, undefined);
    if (state)
      return this.resolveZone(companyId, countryCode, undefined, undefined);
    return null;
  }

  private async getRateByIdOrThrow(
    companyId: string,
    rateId: string,
    zoneId: string,
  ) {
    const rate = await this.db.query.shippingRates.findFirst({
      where: and(
        eq(shippingRates.companyId, companyId),
        eq(shippingRates.id, rateId),
        eq(shippingRates.zoneId, zoneId),
        eq(shippingRates.isActive, true),
      ),
    });
    if (!rate)
      throw new BadRequestException('Shipping rate not found for zone');
    return rate;
  }

  private async pickBestRate(
    companyId: string,
    zoneId: string,
    carrierId: string | null,
  ) {
    const baseWhere = and(
      eq(shippingRates.companyId, companyId),
      eq(shippingRates.zoneId, zoneId),
      eq(shippingRates.isActive, true),
    );

    if (carrierId) {
      const carrierRate = await this.db.query.shippingRates.findFirst({
        where: and(baseWhere, eq(shippingRates.carrierId, carrierId)),
      });
      if (carrierRate) return carrierRate;
    }

    const defaultRate = await this.db.query.shippingRates.findFirst({
      where: and(
        baseWhere,
        isNull(shippingRates.carrierId),
        eq(shippingRates.isDefault, true),
      ),
    });
    if (defaultRate) return defaultRate;

    return await this.db.query.shippingRates.findFirst({
      where: baseWhere,
      orderBy: (t, { desc }) => [desc(t.priority)],
    });
  }

  // -----------------------------
  // MOVED: money helpers (unchanged)
  // -----------------------------
  private addMoney(a: Money, b: Money): Money {
    const x = Number(a ?? '0');
    const y = Number(b ?? '0');
    return (x + y).toFixed(2);
  }

  private negMoney(a: Money): Money {
    const x = Number(a ?? '0');
    return (-x).toFixed(2);
  }

  private mulMoney(unit: Money, qty: number): Money {
    const x = Number(unit ?? '0');
    return (x * Number(qty ?? 0)).toFixed(2);
  }
}
