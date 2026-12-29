// src/modules/inventory/inventory-stock.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  inventoryItems,
  inventoryLocations,
  inventoryReservations,
  invoices,
  orderEvents,
  orderItems,
  orders,
  payments,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { InventoryLocationsService } from './inventory-locations.service';
import { InventoryLedgerService } from './inventory-ledger.service';
import { neverStockedHere, notRemoved } from '../stock-rows';
import {
  adjustmentNote,
  adjustmentReasonProblem,
  type AdjustmentReason,
} from '../adjustment-reasons';
import { stockLinesOf } from 'src/domains/catalog/utils/bundle-selections';

/**
 * The fewest rows the inventory list returns. Admin and the app read a
 * location's whole list in one go, and every variant has a row at every
 * location, so a smaller request would quietly drop products.
 */
export const MIN_OVERVIEW_ROWS = 1000;

type SetInventoryOptions = {
  tx?: db;
  skipCacheBump?: boolean;
  skipAudit?: boolean;
};

type InventoryOverviewQuery = {
  locationId?: string; // if omitted -> default warehouse
  search?: string; // product name / variant title / sku
  status?: 'active' | 'draft' | 'archived'; // product status filter (optional)
  limit?: number;
  offset?: number;
  storeId?: string; // future use
  lowStockOnly?: boolean;
};

type Ref =
  | { refType: 'order'; refId: string }
  | { refType: 'reservation'; refId: string }
  | { refType: 'pos'; refId: string }
  | { refType: string; refId: string }
  | null;

/** How a reservation row ended: released by a person or flow, or expired
 *  by the sweep (which is what makes it eligible for reinstatement). */
type ReleaseOutcome = 'released' | 'expired';

/** Orders the sweep may cancel when their hold runs out. */
const UNPAID_HOLD_STATUSES = new Set(['pending_payment', 'pending_whatsapp']);

/**
 * Totals line quantities per variant. reserveForOrderInTx takes the
 * order's TARGET quantity for a variant, so two lines of the same variant
 * (e.g. the same item twice with different monograms) must be summed
 * first — passed one line at a time, only the larger line was reserved.
 *
 * A bundle line counts as the variants picked for it (metadata
 * .bundleSelections), never its own placeholder variant, so callers must
 * select `metadata` along with variantId and quantity.
 */
export function sumQtyByVariant(
  items: Array<{
    variantId?: string | null;
    quantity?: number | string | null;
    metadata?: unknown;
  }>,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const it of stockLinesOf(items)) {
    totals.set(it.variantId, (totals.get(it.variantId) ?? 0) + it.quantity);
  }
  return totals;
}

/** Enough for any store's Home figure; beyond it the row reads "1000+". */
const LOW_STOCK_COUNT_CAP = 1000;

@Injectable()
export class InventoryStockService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly locationsService: InventoryLocationsService,
    private readonly ledger: InventoryLedgerService,
  ) {}

  /**
   * Low-level stock adjust, used inside transactions.
   * deltaAvailable / deltaReserved can be positive or negative.
   * Will create a row if it doesn't exist (only if resulting stock is non-negative).
   */
  async adjustInventoryInTx(
    tx: db,
    companyId: string,
    productVariantId: string,
    locationId: string,
    deltaAvailable: number,
    deltaReserved = 0,
  ) {
    // 1) Get storeId from the location (authoritative)
    const loc = await tx.query.inventoryLocations.findFirst({
      columns: { id: true, storeId: true, isActive: true },
      where: (f, { and, eq }) =>
        and(eq(f.companyId, companyId), eq(f.id, locationId)),
    });

    if (!loc) {
      throw new BadRequestException(
        'Inventory location not found for this company.',
      );
    }
    if (loc.isActive === false) {
      throw new BadRequestException('Inventory location is inactive.');
    }

    const storeId = loc.storeId;

    // 2) Read existing inventory row
    const existing = await tx.query.inventoryItems.findFirst({
      where: (f, { and, eq }) =>
        and(
          eq(f.companyId, companyId),
          eq(f.productVariantId, productVariantId),
          eq(f.locationId, locationId),
        ),
    });

    // 3) Insert path
    if (!existing) {
      const newAvailable = deltaAvailable;
      const newReserved = deltaReserved;

      if (newAvailable < 0 || newReserved < 0) {
        throw new BadRequestException(
          'Insufficient stock for this operation at the specified location.',
        );
      }

      await tx
        .insert(inventoryItems)
        .values({
          companyId,
          storeId, // ✅ required and valid
          productVariantId,
          locationId,
          available: newAvailable,
          reserved: newReserved,
          safetyStock: 0,
        })
        .execute();

      return;
    }

    // Optional safety check: ensure existing row's storeId matches location's storeId
    // (helps catch legacy/bad data)
    if (existing.storeId !== storeId) {
      throw new BadRequestException(
        'Inventory item store mismatch for the specified location.',
      );
    }

    // 4) Update path
    const newAvailable = existing.available + deltaAvailable;
    const newReserved = existing.reserved + deltaReserved;

    if (newAvailable < 0 || newReserved < 0) {
      throw new BadRequestException(
        'Insufficient stock for this operation at the specified location.',
      );
    }

    await tx
      .update(inventoryItems)
      .set({
        available: newAvailable,
        reserved: newReserved,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItems.id, existing.id))
      .execute();
  }

  /**
   * Hard-set the available quantity for a variant at a location.
   * Useful for initial stock, full stocktakes, etc.
   *
   * `locationId` is optional and falls back to the store's default
   * warehouse, which is what every existing caller relies on. A stock
   * tally counts one location and commits what it counted there, so it
   * names that location explicitly.
   */
  async setInventoryLevel(
    companyId: string,
    productVariantId: string,
    quantity: number,
    safetyStock = 0,
    user?: User,
    ip?: string,
    opts?: SetInventoryOptions & { locationId?: string },
  ) {
    const tx = opts?.tx ?? this.db;

    if (quantity < 0)
      throw new BadRequestException('Quantity cannot be negative');

    const variant = await tx.query.productVariants.findFirst({
      columns: { id: true, storeId: true },
      where: (f, { and, eq }) =>
        and(eq(f.companyId, companyId), eq(f.id, productVariantId)),
    });
    if (!variant) throw new NotFoundException('Variant not found');

    let locationId: string | null;
    if (opts?.locationId) {
      // Verified, not trusted: a location id from the client must belong
      // to this company, or a tally could write stock into another
      // tenant's warehouse.
      const owned = await tx.query.inventoryLocations.findFirst({
        columns: { id: true },
        where: (f, { and, eq }) =>
          and(eq(f.companyId, companyId), eq(f.id, opts.locationId!)),
      });
      if (!owned) throw new NotFoundException('Location not found');
      locationId = owned.id;
    } else {
      locationId = await this.getDefaultWarehouseLocationId(
        companyId,
        variant.storeId,
      );
    }

    if (!locationId) {
      return { items: [], locationId: null };
    }

    const existing = await tx.query.inventoryItems.findFirst({
      where: (fields, { and, eq }) =>
        and(
          eq(fields.companyId, companyId),
          eq(fields.productVariantId, productVariantId),
          eq(fields.locationId, locationId),
        ),
    });

    let before: any = null;
    let after: any = null;

    if (!existing) {
      const [inserted] = await tx
        .insert(inventoryItems)
        .values({
          companyId,
          storeId: variant.storeId,
          productVariantId,
          locationId,
          available: quantity,
          reserved: 0,
          safetyStock,
        })
        .returning()
        .execute();
      after = inserted;

      // first time stock is set — log as initial stock entry
      await this.ledger.logInTx(tx as db, {
        companyId,
        locationId,
        productVariantId,
        type: 'adjustment',
        deltaAvailable: quantity,
        ref: null,
        note: `Initial stock set (${quantity} units)`,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        meta: { quantity, safetyStock, reason: 'initial_stock_set' },
      });
    } else {
      before = existing;
      const [updated] = await tx
        .update(inventoryItems)
        .set({
          storeId: variant.storeId,
          available: quantity,
          safetyStock,
          updatedAt: new Date(),
        })
        .where(eq(inventoryItems.id, existing.id))
        .returning()
        .execute();
      after = updated;

      const delta = quantity - Number(existing.available);

      // only log if something actually changed
      if (delta !== 0) {
        await this.ledger.logInTx(tx as db, {
          companyId,
          locationId,
          productVariantId,
          type: 'adjustment',
          deltaAvailable: delta,
          ref: null,
          note: `Stock level set to ${quantity} (${delta > 0 ? `+${delta}` : delta})`,
          actorUserId: user?.id ?? null,
          ipAddress: ip ?? null,
          meta: {
            before: existing.available,
            after: quantity,
            delta,
            safetyStock,
            reason: 'stock_level_set',
          },
        });
      }
    }

    if (!opts?.skipCacheBump) await this.cache.bumpCompanyVersion(companyId);

    if (!opts?.skipAudit && user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'inventory_item',
        entityId: after.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Set inventory level at default store warehouse',
        changes: { companyId, productVariantId, locationId, before, after },
      });
    }

    return after;
  }

  /**
   * Adjust the available quantity for a variant at a location by a delta.
   * Uses same safety checks as transfers (no negative).
   */
  async adjustInventoryLevel(
    companyId: string,
    productVariantId: string,
    locationId: string,
    delta: number,
    user?: User,
    ip?: string,
    /**
     * Why (see ADJUSTMENT_REASONS), kept on the movement for the Stock
     * Losses report, and the movement's note: what the person wrote, or
     * the reason an AI Assistant change gave.
     */
    opts?: { note?: string; reason?: AdjustmentReason },
  ) {
    const reason = opts?.reason;
    if (reason) {
      const problem = adjustmentReasonProblem(reason, delta, opts?.note);
      if (problem) throw new BadRequestException(problem);
    }
    await this.locationsService.findLocationByIdOrThrow(companyId, locationId);

    const result = await this.db.transaction(async (tx) => {
      await this.adjustInventoryInTx(
        tx,
        companyId,
        productVariantId,
        locationId,
        delta,
      );

      await this.ledger.logInTx(tx, {
        companyId,
        locationId,
        productVariantId,
        type: 'adjustment',
        deltaAvailable: delta,
        ref: null,
        note: adjustmentNote(reason, opts?.note, delta),
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        meta: reason ? { delta, reason } : { delta },
      });

      const updated = await tx.query.inventoryItems.findFirst({
        where: and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.productVariantId, productVariantId),
          eq(inventoryItems.locationId, locationId),
        ),
      });

      return updated;
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip && result) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'inventory_item',
        entityId: result.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Adjusted inventory level at location',
        changes: {
          companyId,
          productVariantId,
          locationId,
          delta,
          ...(reason ? { reason } : {}),
        },
      });
    }

    return result;
  }

  private async getDefaultWarehouseLocationId(
    companyId: string,
    storeId: string,
  ) {
    const row = await this.db.query.inventoryLocations.findFirst({
      columns: { id: true },
      where: (f, { and, eq }) =>
        and(
          eq(f.companyId, companyId),
          eq(f.storeId, storeId),
          eq(f.type, 'warehouse'),
          eq(f.isDefault, true),
          eq(f.isActive, true),
        ),
    });

    return row?.id ?? null;
  }

  async getInventoryOverview(companyId: string, query: InventoryOverviewQuery) {
    const {
      search,
      status,
      storeId,
      limit = 50,
      offset = 0,
      lowStockOnly = false,
    } = query;

    if (!storeId) throw new BadRequestException('storeId is required');

    // ✅ store-aware default warehouse
    const locationId =
      query.locationId ??
      (await this.getDefaultWarehouseLocationId(companyId, storeId));

    if (!locationId) return [];

    const cacheKey = [
      'inventory',
      'overview',
      'store',
      storeId,
      'location',
      locationId,
      'status',
      status ?? 'any',
      'search',
      (search ?? '').trim() || 'none',
      'limit',
      String(limit),
      'offset',
      String(offset),
      'lowStockOnly',
      String(lowStockOnly),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      // ✅ location must belong to store (no join table needed)
      const location = await this.db.query.inventoryLocations.findFirst({
        columns: { id: true },
        where: (f, { and, eq }) =>
          and(
            eq(f.companyId, companyId),
            eq(f.storeId, storeId),
            eq(f.id, locationId),
            eq(f.isActive, true),
          ),
      });

      if (!location) {
        return [];
      }

      const whereClauses: any[] = [
        eq(productVariants.companyId, companyId),
        eq(products.storeId, storeId), // ✅ product scope
        eq(inventoryLocations.id, locationId), // single chosen location
        eq(inventoryLocations.storeId, storeId), // ✅ location scope
      ];

      if (status) whereClauses.push(eq(products.status, status));

      if (search && search.trim()) {
        const q = `%${search.trim()}%`;
        whereClauses.push(
          or(
            ilike(products.name, q),
            ilike(productVariants.title, q),
            ilike(productVariants.sku, q),
            // Barcode was selected in the result but never searched, so
            // the mobile stock-adjust scanner could not find a variant
            // by the code it had just scanned.
            ilike(productVariants.barcode, q),
          ),
        );
      }

      const rows = await this.db
        .select({
          locationId: inventoryLocations.id,
          locationName: inventoryLocations.name,
          locationType: inventoryLocations.type,

          productId: products.id,
          productName: products.name,
          productStatus: products.status,

          variantId: productVariants.id,
          variantTitle: productVariants.title,
          sku: productVariants.sku,
          barcode: productVariants.barcode,
          isVariantActive: productVariants.isActive,

          // ✅ only rows that exist in inventory_items for this location will appear
          available: inventoryItems.available,
          reserved: inventoryItems.reserved,
          safetyStock: inventoryItems.safetyStock,
          updatedAt: inventoryItems.updatedAt,
          notStocked: neverStockedHere,
        })
        .from(inventoryItems) // ✅ start from inventoryItems to guarantee location-scoped results
        .innerJoin(
          inventoryLocations,
          and(
            eq(inventoryLocations.companyId, companyId),
            eq(inventoryLocations.storeId, storeId),
            eq(inventoryLocations.id, locationId),
            eq(inventoryLocations.id, inventoryItems.locationId),
          ),
        )
        .innerJoin(
          productVariants,
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, inventoryItems.productVariantId),
          ),
        )
        .innerJoin(
          products,
          and(
            eq(products.companyId, companyId),
            eq(products.id, productVariants.productId),
            eq(products.storeId, storeId),
          ),
        )
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.locationId, locationId),

            // ✅ enforce store scope if column exists
            eq(inventoryItems.storeId, storeId),
            notRemoved,
            // optional filters:
            ...(status ? [eq(products.status, status)] : []),
            ...(lowStockOnly
              ? [
                  sql`${inventoryItems.available} - ${inventoryItems.reserved} <= ${inventoryItems.safetyStock}`,
                  sql`NOT ${neverStockedHere}`,
                ]
              : []),
            ...(search?.trim()
              ? [
                  or(
                    ilike(products.name, `%${search.trim()}%`),
                    ilike(productVariants.title, `%${search.trim()}%`),
                    ilike(productVariants.sku, `%${search.trim()}%`),
                  ),
                ]
              : []),
          ),
        )
        .orderBy(products.name, productVariants.title)
        .limit(limit)
        .offset(offset)
        .execute();

      return rows.map((r) => {
        // `available` is the gross/total physical count at this location
        // (reservations don't decrement it — see reserveInTx, which only
        // increments `reserved`). So `onHand` IS `available`, not
        // available + reserved (that double-counts, since reserved is a
        // subset of available, not additional to it) — and what's truly
        // sellable right now is available minus what's committed and held
        // back as a safety buffer, same formula as the cart's own hard
        // check (InventoryAvailabilityService.assertAvailable).
        const available = Number(r.available ?? 0);
        const reserved = Number(r.reserved ?? 0);
        const safetyStock = Number(r.safetyStock ?? 0);
        const sellable = Math.max(0, available - reserved - safetyStock);

        return {
          ...r,
          inStock: sellable,
          committed: reserved,
          onHand: available,
          lowStock: !r.notStocked && available - reserved <= safetyStock,
        };
      });
    });
  }

  // getInventoryOverview filtered to its `lowStock` rule (available -
  // reserved <= safetyStock, leaving out "Not stocked" rows) in the query
  // itself, so the limit counts low rows rather than cutting the list off
  // by name first. Same query and caching as the admin inventory page, so
  // a chat/assistant tool gets the numbers that page shows.
  /**
   * How many rows the low-stock list has at a location, by the same query
   * and cache as the inventory page's low filter, so the number on Home
   * matches the list it opens.
   */
  async countLowStock(companyId: string, storeId: string, locationId?: string) {
    const rows = await this.getInventoryOverview(companyId, {
      storeId,
      locationId,
      lowStockOnly: true,
      limit: LOW_STOCK_COUNT_CAP,
    });
    return rows.length;
  }

  async getLowStockItems(
    companyId: string,
    storeId: string,
    locationId?: string,
  ) {
    return this.getInventoryOverview(companyId, {
      storeId,
      locationId,
      lowStockOnly: true,
      limit: 200,
    });
  }

  /**
   * Which of these variants are short across the whole store, in the order
   * given. Stock at any active location counts, so a top seller kept at a
   * shop isn't called low because the warehouse has none. Variants that
   * have never been stocked anywhere are left out.
   */
  async getLowStockAcrossStore(
    companyId: string,
    storeId: string,
    variantIds: string[],
  ) {
    if (!variantIds.length) return [];

    const rows = await this.db
      .select({
        productId: products.id,
        productName: products.name,
        variantId: productVariants.id,
        variantTitle: productVariants.title,
        sellable: sql<string>`sum(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock})`,
      })
      .from(inventoryItems)
      .innerJoin(
        inventoryLocations,
        and(
          eq(inventoryLocations.id, inventoryItems.locationId),
          eq(inventoryLocations.isActive, true),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .innerJoin(
        productVariants,
        eq(productVariants.id, inventoryItems.productVariantId),
      )
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.storeId, storeId),
          inArray(inventoryItems.productVariantId, variantIds),
          notRemoved,
        ),
      )
      .groupBy(
        products.id,
        products.name,
        productVariants.id,
        productVariants.title,
      )
      .having(
        sql`sum(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}) <= 0
          AND bool_or(NOT ${neverStockedHere})`,
      )
      .execute();

    const byVariant = new Map(rows.map((r) => [r.variantId, r]));
    return variantIds.flatMap((variantId) => {
      const row = byVariant.get(variantId);
      if (!row) return [];
      const { sellable, ...item } = row;
      return [{ ...item, inStock: Math.max(0, Number(sellable)) }];
    });
  }

  // --------------------------
  // Cart and Order Helpers
  // --------------------------
  async reserveInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    productVariantId: string,
    qty: number,
    expiresAt: Date | null = null,
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    // 1) check existing reservation for this order + variant + location
    const existing = await tx
      .select({ quantity: inventoryReservations.quantity })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.locationId, locationId),
          eq(inventoryReservations.productVariantId, productVariantId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();

    const alreadyReserved = Number(existing?.[0]?.quantity ?? 0);
    const delta = qty - alreadyReserved;

    // idempotent: already reserved enough
    if (delta <= 0) return;

    // 2) reserve only the delta on inventory_items (sellable guard)
    const updated = await tx
      .update(inventoryItems)
      .set({
        reserved: sql<number>`${inventoryItems.reserved} + ${delta}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
          sql`(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}) >= ${delta}`,
        ),
      )
      .returning({ id: inventoryItems.id })
      .execute();

    if (updated.length === 0) {
      throw new BadRequestException('Insufficient sellable stock to reserve.');
    }

    // ✅ ledger: reserve increases reserved
    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId,
      type: 'reserve',
      deltaAvailable: 0,
      deltaReserved: +delta,
      ref: { refType: 'order', refId: orderId },
      note: 'Reserved stock for order',
      meta: { requestedQty: qty, alreadyReserved, delta },
    });

    // 3) upsert reservation row to target qty
    await tx
      .insert(inventoryReservations)
      .values({
        companyId,
        orderId,
        locationId,
        productVariantId,
        quantity: qty,
        status: 'reserved' as any,
        expiresAt,
      } as any)
      .onConflictDoUpdate({
        target: [
          inventoryReservations.companyId,
          inventoryReservations.orderId,
          inventoryReservations.locationId,
          inventoryReservations.productVariantId,
        ],
        set: {
          quantity: qty,
          status: 'reserved' as any,
          expiresAt,
        },
      })
      .execute();
  }

  async reserveForOrderInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    productVariantId: string,
    qty: number,
    note?: string,
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    // existing reservation for this order+variant+location
    const existing = await tx
      .select({ quantity: inventoryReservations.quantity })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.locationId, locationId),
          eq(inventoryReservations.productVariantId, productVariantId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();

    const already = Number(existing?.[0]?.quantity ?? 0);
    const delta = qty - already;

    if (delta <= 0) return;

    const updated = await tx
      .update(inventoryItems)
      .set({
        reserved: sql<number>`${inventoryItems.reserved} + ${delta}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
          sql`(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}) >= ${delta}`,
        ),
      )
      .returning({ id: inventoryItems.id })
      .execute();

    if (updated.length === 0) {
      // Fetch current state to give a meaningful error
      const [inv] = await tx
        .select({
          available: inventoryItems.available,
          reserved: inventoryItems.reserved,
          safetyStock: inventoryItems.safetyStock,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.locationId, locationId),
            eq(inventoryItems.productVariantId, productVariantId),
          ),
        )
        .execute();

      const available = Number(inv?.available ?? 0);
      const reserved = Number(inv?.reserved ?? 0);
      const safetyStock = Number(inv?.safetyStock ?? 0);
      const sellable = Math.max(available - reserved - safetyStock, 0);
      // Always refuse. With some stock but less than asked for, this used
      // to fall through and write the reservation row and ledger entry
      // without raising `reserved` — a phantom hold that let the stock be
      // sold again and made the eventual release fail.
      throw new BadRequestException(
        sellable > 0
          ? `Insufficient sellable stock to reserve: ${sellable} available, ${delta} needed.`
          : 'Insufficient sellable stock to reserve.',
      );
    }

    // ✅ ledger
    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId,
      type: 'reserve',
      deltaReserved: +delta,
      ref: { refType: 'order', refId: orderId },
      note: note ?? `Reserved stock for order ${orderId}`,
      meta: { requestedQty: qty, alreadyReserved: already, delta },
    });

    await tx
      .insert(inventoryReservations)
      .values({
        companyId,
        orderId,
        locationId,
        productVariantId,
        quantity: qty,
        status: 'reserved' as any,
        expiresAt: null,
      } as any)
      .onConflictDoUpdate({
        target: [
          inventoryReservations.companyId,
          inventoryReservations.orderId,
          inventoryReservations.locationId,
          inventoryReservations.productVariantId,
        ],
        set: {
          quantity: qty,
          status: 'reserved' as any,
          // Clear any deadline left on a row reused after it expired —
          // otherwise the sweep would release a reinstated hold again on
          // its next run.
          expiresAt: null,
        },
      })
      .execute();
  }

  /**
   * Releases every live reservation an order holds, from the reservation
   * rows themselves — not from the order's lines, which differ from what
   * was reserved for bundles (checkout reserves their components). Rows
   * are kept, marked with `outcome`, so the hold's history survives and an
   * `expired` hold can be reinstated if a late payment arrives.
   */
  async releaseOrderReservationsInTx(
    tx: db,
    companyId: string,
    orderId: string,
    outcome: ReleaseOutcome = 'released',
  ) {
    const rows = await tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .execute();

    for (const r of rows) {
      const qty = Number(r.quantity ?? 0);
      if (qty <= 0) continue;

      await this.releaseReservationInTx(
        tx,
        companyId,
        orderId,
        r.locationId,
        r.productVariantId,
        qty,
        { refType: 'order', refId: orderId },
        { reservationId: r.id, outcome },
        outcome,
      );
    }
  }

  /** Whether an order still holds any live reservation. */
  async hasActiveReservationsInTx(
    tx: db,
    companyId: string,
    orderId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: inventoryReservations.id })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();
    return !!row;
  }

  /** The quantity an order currently holds for one variant at a location. */
  async reservedQtyForOrderInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    productVariantId: string,
  ): Promise<number> {
    const [row] = await tx
      .select({ quantity: inventoryReservations.quantity })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.locationId, locationId),
          eq(inventoryReservations.productVariantId, productVariantId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();
    return Number(row?.quantity ?? 0);
  }

  /**
   * Re-reserves the holds the sweep expired on an order. `strict` throws
   * on the first variant that has sold out meanwhile (fulfilment can't
   * ship what isn't there); otherwise the sold-out variants come back as
   * shortfalls and the rest are still re-reserved.
   */
  async reReserveExpiredInTx(
    tx: db,
    companyId: string,
    orderId: string,
    opts: { strict: boolean; note?: string },
  ): Promise<Array<{ variantId: string; quantity: number }>> {
    const expired = await tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'expired' as any),
        ),
      )
      .execute();

    const shortfalls: Array<{ variantId: string; quantity: number }> = [];
    for (const r of expired) {
      const qty = Number(r.quantity ?? 0);
      if (qty <= 0) continue;
      try {
        await this.reserveForOrderInTx(
          tx,
          companyId,
          orderId,
          r.locationId,
          r.productVariantId,
          qty,
          opts.note ?? `Re-reserved stock for order ${orderId}`,
        );
      } catch (err) {
        // Only a stock shortfall is recoverable here; a failed guarded
        // UPDATE runs no SQL error, so the transaction stays usable.
        if (opts.strict || !(err instanceof BadRequestException)) throw err;
        shortfalls.push({ variantId: r.productVariantId, quantity: qty });
      }
    }
    return shortfalls;
  }

  /**
   * Holds up to `qty` of a variant for an order at a location: all of it
   * when the stock is there, otherwise whatever is left. Returns how many
   * couldn't be held. For orders whose money has already arrived, which a
   * shortage mustn't refuse: Payment First takes orders without stock.
   */
  async holdUpToInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    productVariantId: string,
    qty: number,
    note?: string,
  ): Promise<number> {
    if (!Number.isFinite(qty) || qty <= 0) return 0;
    try {
      await this.reserveForOrderInTx(
        tx,
        companyId,
        orderId,
        locationId,
        productVariantId,
        qty,
        note,
      );
      return 0;
    } catch (err) {
      // A failed guarded UPDATE runs no SQL error, so the transaction
      // stays usable; anything else is a real failure.
      if (!(err instanceof BadRequestException)) throw err;
    }

    const held = await this.reservedQtyForOrderInTx(
      tx,
      companyId,
      orderId,
      locationId,
      productVariantId,
    );
    const [inv] = await tx
      .select({
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
        ),
      )
      .execute();
    const sellable = Math.max(
      Number(inv?.available ?? 0) -
        Number(inv?.reserved ?? 0) -
        Number(inv?.safetyStock ?? 0),
      0,
    );
    const target = Math.min(held + sellable, qty);
    if (target > held) {
      await this.reserveForOrderInTx(
        tx,
        companyId,
        orderId,
        locationId,
        productVariantId,
        target,
        note,
      );
    }
    return qty - Math.max(target, held);
  }

  /**
   * Brings an order's hold in line with its lines at one location. Each
   * variant's total is held there, as much as is in stock. Holds at
   * other locations, for variants no longer on the order, or above what
   * the lines need are released. Returns what couldn't be fully held.
   */
  async syncOrderHoldToLinesInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    note?: string,
  ): Promise<Array<{ variantId: string; quantity: number }>> {
    const items = await tx
      .select({
        variantId: orderItems.variantId,
        quantity: orderItems.quantity,
        metadata: orderItems.metadata,
      })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();
    const needed = sumQtyByVariant(items);

    const rows = await tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .execute();
    for (const r of rows) {
      const want =
        r.locationId === locationId ? (needed.get(r.productVariantId) ?? 0) : 0;
      const excess = Number(r.quantity ?? 0) - want;
      if (excess > 0) {
        await this.releaseReservationInTx(
          tx,
          companyId,
          orderId,
          r.locationId,
          r.productVariantId,
          excess,
          { refType: 'order', refId: orderId },
          { reservationId: r.id },
        );
      }
    }

    const shortfalls: Array<{ variantId: string; quantity: number }> = [];
    for (const [variantId, qty] of needed) {
      const short = await this.holdUpToInTx(
        tx,
        companyId,
        orderId,
        locationId,
        variantId,
        qty,
        note,
      );
      if (short > 0) shortfalls.push({ variantId, quantity: short });
    }
    return shortfalls;
  }

  /**
   * Whether an order's stock follows its lines through edits: Stock First
   * orders always hold, and Payment First orders once someone has held
   * their stock (see holdOrderStockInTx).
   */
  async orderHoldsStockInTx(
    tx: db,
    companyId: string,
    order: { id: string; fulfillmentModel?: string | null },
  ): Promise<boolean> {
    if (order.fulfillmentModel === 'stock_first') return true;
    if (order.fulfillmentModel !== 'payment_first') return false;
    return this.hasActiveReservationsInTx(tx, companyId, order.id);
  }

  /** Locks a Payment First order that can still have its stock held. */
  private async lockHoldableOrderInTx(
    tx: db,
    companyId: string,
    orderId: string,
  ) {
    const [order] = await tx
      .select({
        status: orders.status,
        fulfillmentModel: orders.fulfillmentModel,
        originInventoryLocationId: orders.originInventoryLocationId,
        orderNumber: orders.orderNumber,
        storeId: orders.storeId,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .for('update')
      .execute();

    if (!order) throw new NotFoundException('Order not found');
    if (order.fulfillmentModel !== 'payment_first') {
      throw new BadRequestException(
        'Only Payment First orders hold stock by hand; Stock First orders hold it from the start.',
      );
    }
    if (['fulfilled', 'cancelled', 'refunded'].includes(order.status)) {
      throw new BadRequestException(
        `A ${order.status} order's stock can't be held or released.`,
      );
    }
    if (!order.originInventoryLocationId) {
      throw new BadRequestException(
        'Set the fulfilment location before holding stock.',
      );
    }
    return order as typeof order & { originInventoryLocationId: string };
  }

  /**
   * Holds a Payment First order's stock at its location, so it can't be
   * sold to anyone else before dispatch. Payment First holds nothing
   * until dispatch by default; a person chooses to hold, typically once a
   * deposit or full payment is in (the order page's Hold stock, or the
   * till's tick box when taking payment).
   *
   * Short stock doesn't refuse: what's there is held and the rest comes
   * back as shortfalls. Holding again tops up after a restock. From then
   * on edits, location changes and dispatch keep the hold in step.
   */
  async holdOrderStockInTx(
    tx: db,
    companyId: string,
    orderId: string,
    actorUserId: string | null,
  ): Promise<{
    orderNumber: string | null;
    storeId: string | null;
    locationId: string;
    shortfalls: Array<{ variantId: string; quantity: number }>;
  }> {
    const order = await this.lockHoldableOrderInTx(tx, companyId, orderId);
    const label = order.orderNumber ?? orderId;

    const shortfalls = await this.syncOrderHoldToLinesInTx(
      tx,
      companyId,
      orderId,
      order.originInventoryLocationId,
      `Held stock for order ${label}`,
    );

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'stock_held',
      fromStatus: order.status,
      toStatus: order.status,
      actorUserId,
      message: shortfalls.length
        ? `Stock held, but ${shortfalls.length} item(s) are short at this location. Restock or transfer before dispatch.`
        : 'Stock held for this order.',
    } as any);

    return {
      orderNumber: order.orderNumber ?? null,
      storeId: order.storeId ?? null,
      locationId: order.originInventoryLocationId,
      shortfalls,
    };
  }

  /** Lets go of a Payment First order's held stock. */
  async releaseOrderStockInTx(
    tx: db,
    companyId: string,
    orderId: string,
    actorUserId: string | null,
  ): Promise<{ storeId: string | null; locationId: string }> {
    const order = await this.lockHoldableOrderInTx(tx, companyId, orderId);
    await this.releaseOrderReservationsInTx(tx, companyId, orderId);
    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'stock_released',
      fromStatus: order.status,
      toStatus: order.status,
      actorUserId,
      message: 'Held stock released.',
    } as any);
    return {
      storeId: order.storeId ?? null,
      locationId: order.originInventoryLocationId,
    };
  }

  /** Any money received against the order, directly or via its invoice. */
  private async orderHasPaymentInTx(
    tx: db,
    companyId: string,
    orderId: string,
  ): Promise<boolean> {
    const [paid] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'succeeded' as any),
        ),
      )
      .limit(1)
      .execute();
    if (paid) return true;

    const [inv] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          sql`${invoices.paidMinor} > 0`,
        ),
      )
      .limit(1)
      .execute();
    return !!inv;
  }

  /**
   * Reservation expiry sweep. A hold gets a deadline at checkout when the
   * order is created unpaid (card: 60 min, bank transfer: the store's
   * setting, WhatsApp: 48h). For each order whose deadline has passed:
   *
   * - still unpaid (pending_payment / pending_whatsapp, no money received):
   *   release the stock (rows marked `expired`) and cancel the order;
   * - moved on (paid, confirmed, lay-buy…): keep the stock held and clear
   *   the deadline. Without this a paid order lost its stock the moment
   *   the deadline passed, since nothing cleared it on payment.
   */
  async sweepExpiredReservations(): Promise<void> {
    const expired = await this.db
      .select({
        orderId: inventoryReservations.orderId,
        companyId: inventoryReservations.companyId,
      })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.status, 'reserved' as any),
          isNotNull(inventoryReservations.expiresAt),
          lt(inventoryReservations.expiresAt, new Date()),
        ),
      )
      .execute();

    // de-dupe to one pass per order (an order can reserve several
    // variant/location rows, all sharing the same expiresAt)
    const seen = new Set<string>();
    const orderRefs = expired.filter((r) => {
      const key = `${r.companyId}:${r.orderId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const touchedCompanies = new Set<string>();

    for (const ref of orderRefs) {
      await this.db.transaction(async (tx) => {
        // Locked first: a payment landing now waits for this decision,
        // then sees the result (and reinstates the order if it expired).
        const [order] = await tx
          .select({ status: orders.status })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, ref.companyId),
              eq(orders.id, ref.orderId),
            ),
          )
          .for('update')
          .execute();

        // A hold whose order no longer exists holds stock for nobody.
        if (!order) {
          await this.releaseOrderReservationsInTx(
            tx,
            ref.companyId,
            ref.orderId,
          );
          touchedCompanies.add(ref.companyId);
          return;
        }

        const unpaid =
          UNPAID_HOLD_STATUSES.has(order.status) &&
          !(await this.orderHasPaymentInTx(tx, ref.companyId, ref.orderId));

        if (!unpaid) {
          await tx
            .update(inventoryReservations)
            .set({ expiresAt: null } as any)
            .where(
              and(
                eq(inventoryReservations.companyId, ref.companyId),
                eq(inventoryReservations.orderId, ref.orderId),
                eq(inventoryReservations.status, 'reserved' as any),
              ),
            )
            .execute();
          return;
        }

        await this.releaseOrderReservationsInTx(
          tx,
          ref.companyId,
          ref.orderId,
          'expired',
        );

        await tx
          .update(orders)
          .set({ status: 'cancelled' as any, updatedAt: new Date() })
          .where(
            and(
              eq(orders.companyId, ref.companyId),
              eq(orders.id, ref.orderId),
            ),
          )
          .execute();

        await tx.insert(orderEvents).values({
          companyId: ref.companyId,
          orderId: ref.orderId,
          type: 'cancelled',
          fromStatus: order.status,
          toStatus: 'cancelled',
          actorUserId: null,
          message:
            'Cancelled automatically: not paid before its stock hold ran out. Stock released.',
        } as any);

        touchedCompanies.add(ref.companyId);
      });
    }

    for (const companyId of touchedCompanies) {
      await this.cache.bumpCompanyVersion(companyId);
    }
  }

  /**
   * A payment has arrived for an order the sweep auto-cancelled (a card
   * payment finished late, a transfer confirmed after the window). Brings
   * the order back to pending_payment — so the caller's own paid
   * transition applies — and re-reserves what its hold covered. Stock
   * that sold out meanwhile comes back as shortfalls instead of failing
   * the payment: the money has already moved, and the merchant restocks
   * or refunds. Orders cancelled by a person are left alone.
   */
  async reinstateExpiredOrderInTx(
    tx: db,
    companyId: string,
    orderId: string,
  ): Promise<{
    reinstated: boolean;
    orderNumber: string | null;
    storeId: string | null;
    shortfalls: Array<{ variantId: string; quantity: number }>;
  }> {
    const none = {
      reinstated: false,
      orderNumber: null,
      storeId: null,
      shortfalls: [],
    };

    const [order] = await tx
      .select({
        status: orders.status,
        orderNumber: orders.orderNumber,
        storeId: orders.storeId,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .for('update')
      .execute();

    if (!order || order.status !== 'cancelled') return none;

    const [expiredRow] = await tx
      .select({ id: inventoryReservations.id })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'expired' as any),
        ),
      )
      .limit(1)
      .execute();

    if (!expiredRow) return none;

    const shortfalls = await this.reReserveExpiredInTx(tx, companyId, orderId, {
      strict: false,
      note: `Re-reserved: order ${order.orderNumber ?? orderId} paid after its stock hold expired`,
    });

    await tx
      .update(orders)
      .set({ status: 'pending_payment' as any, updatedAt: new Date() })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'reinstated',
      fromStatus: 'cancelled',
      toStatus: 'pending_payment',
      actorUserId: null,
      message: shortfalls.length
        ? `Payment arrived after the stock hold expired. Order reinstated, but ${shortfalls.length} item(s) are no longer in stock — restock or refund.`
        : 'Payment arrived after the stock hold expired. Order reinstated and stock re-reserved.',
    } as any);

    return {
      reinstated: true,
      orderNumber: order.orderNumber ?? null,
      storeId: order.storeId ?? null,
      shortfalls,
    };
  }

  async releaseReservationInTx(
    tx: db,
    companyId: string,
    orderId: string,
    locationId: string,
    productVariantId: string,
    qty: number,
    ref?: Ref,
    meta?: any,
    outcome: ReleaseOutcome = 'released',
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    // Only what this order holds here is released. This used to take
    // `qty` off the location's shared count whatever the order held, so
    // removing a line from an order that held less (or nothing) took other
    // orders' holds off the count, and their own release or fulfilment
    // later failed with "reserved too low".
    const [row] = await tx
      .select({
        id: inventoryReservations.id,
        quantity: inventoryReservations.quantity,
      })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.locationId, locationId),
          eq(inventoryReservations.productVariantId, productVariantId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();

    if (!row) return;
    const held = Number(row.quantity ?? 0);
    const release = Math.min(qty, held);

    // A count already short of the holds (from the bug above) stops at
    // zero rather than blocking the order.
    const [inv] = await tx
      .select({ id: inventoryItems.id, reserved: inventoryItems.reserved })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
        ),
      )
      .for('update')
      .limit(1)
      .execute();
    const fromCount = Math.min(
      release,
      Math.max(Number(inv?.reserved ?? 0), 0),
    );

    if (inv && fromCount > 0) {
      await tx
        .update(inventoryItems)
        .set({
          reserved: sql<number>`${inventoryItems.reserved} - ${fromCount}`,
          updatedAt: new Date(),
        })
        .where(eq(inventoryItems.id, inv.id))
        .execute();

      await this.ledger.logInTx(tx, {
        companyId,
        locationId,
        productVariantId,
        type: 'release',
        deltaReserved: -fromCount,
        ref: ref ?? null,
        note: 'Released reserved stock',
        meta:
          fromCount < release
            ? { ...(meta ?? {}), countWasShort: release - fromCount }
            : meta,
      });
    }

    // Shrink the order's reservation row rather than deleting it. A partial
    // release (a manual order's line cut from 5 to 3) used to drop the
    // whole row, leaving the other 3 counted in `reserved` with nothing to
    // fulfil or release them later. A fully released row is kept too,
    // marked with its outcome, as the order's hold history.
    const remaining = held - release;
    await tx
      .update(inventoryReservations)
      .set(
        (remaining > 0 ? { quantity: remaining } : { status: outcome }) as any,
      )
      .where(eq(inventoryReservations.id, row.id))
      .execute();
  }

  async fulfillOrderReservationsInTx(
    tx: db,
    companyId: string,
    orderId: string,
  ) {
    const rows = await tx
      .select()
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .execute();

    for (const r of rows) {
      const qty = Number(r.quantity ?? 0);
      if (qty <= 0) continue;

      await this.fulfillFromReservationInTx(
        tx,
        companyId,
        r.locationId,
        r.productVariantId,
        qty,
        { refType: 'order', refId: orderId },
        { reservationId: r.id },
      );

      await tx
        .update(inventoryReservations)
        .set({ status: 'fulfilled' as any })
        .where(
          and(
            eq(inventoryReservations.companyId, companyId),
            eq(inventoryReservations.id, r.id),
          ),
        )
        .execute();
    }
  }

  async fulfillFromReservationInTx(
    tx: db,
    companyId: string,
    locationId: string,
    productVariantId: string,
    qty: number,
    ref?: Ref,
    meta?: any,
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    const [inv] = await tx
      .select({
        id: inventoryItems.id,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
        ),
      )
      .for('update')
      .limit(1)
      .execute();

    const available = Number(inv?.available ?? 0);
    if (!inv || available < qty) {
      throw new BadRequestException(
        await this.cannotFulfilMessage(
          tx,
          companyId,
          locationId,
          productVariantId,
          available,
          qty,
        ),
      );
    }

    // The goods are on hand. A held count already short of the order's
    // hold (see releaseReservationInTx) stops at zero instead of
    // refusing the fulfilment.
    const fromHeld = Math.min(qty, Math.max(Number(inv.reserved ?? 0), 0));

    await tx
      .update(inventoryItems)
      .set({
        available: sql<number>`${inventoryItems.available} - ${qty}`,
        reserved: sql<number>`${inventoryItems.reserved} - ${fromHeld}`,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItems.id, inv.id))
      .execute();

    // ✅ ledger: fulfill reduces available and reserved
    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId,
      type: 'fulfill',
      deltaAvailable: -qty,
      deltaReserved: -fromHeld,
      ref: ref ?? null,
      note: 'Fulfilled reserved stock',
      meta:
        fromHeld < qty
          ? { ...(meta ?? {}), countWasShort: qty - fromHeld }
          : meta,
    });
  }

  /**
   * Why a held line can't be fulfilled, by item and location: the stock
   * there was set or counted below what the order needs after it was
   * held (stock edits stop at zero, not at what's held).
   */
  private async cannotFulfilMessage(
    tx: db,
    companyId: string,
    locationId: string,
    productVariantId: string,
    available: number,
    qty: number,
  ) {
    const [names] = await tx
      .select({
        product: products.name,
        variant: productVariants.title,
        location: inventoryLocations.name,
      })
      .from(productVariants)
      .leftJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(
        inventoryLocations,
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.id, locationId),
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.id, productVariantId),
        ),
      )
      .limit(1)
      .execute();

    const item =
      [names?.product, names?.variant].filter(Boolean).join(' — ') || 'An item';
    const place = names?.location?.trim() || 'its location';
    return `${item}: ${place} has ${Math.max(available, 0)}, and this order needs ${qty}. Add the stock there, or fulfil from another location.`;
  }

  async deductAvailableInTx(
    tx: db,
    companyId: string,
    locationId: string,
    variantId: string,
    qty: number,
    ref?: Ref,
    meta?: any,
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    const rows = await tx
      .update(inventoryItems)
      .set({
        available: sql<number>`${inventoryItems.available} - ${qty}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, variantId),
          sql`(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}) >= ${qty}`,
        ),
      )
      .returning({ id: inventoryItems.id })
      .execute();

    if (rows.length === 0) {
      throw new BadRequestException('Insufficient sellable stock to deduct.');
    }

    // ✅ ledger: POS deduct reduces available only
    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId: variantId,
      type: 'pos_deduct',
      deltaAvailable: -qty,
      deltaReserved: 0,
      ref: ref ?? null,
      note: 'POS deducted stock',
      meta,
    });
  }
}
