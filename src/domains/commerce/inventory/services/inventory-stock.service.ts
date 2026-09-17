// src/modules/inventory/inventory-stock.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, ilike, isNotNull, lt, or, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  inventoryItems,
  inventoryLocations,
  inventoryReservations,
  orders,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { InventoryLocationsService } from './inventory-locations.service';
import { InventoryLedgerService } from './inventory-ledger.service';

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
};

type Ref =
  | { refType: 'order'; refId: string }
  | { refType: 'reservation'; refId: string }
  | { refType: 'pos'; refId: string }
  | { refType: string; refId: string }
  | null;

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
      if (!opts?.skipCacheBump) {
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
      }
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
      if (delta !== 0 && !opts?.skipCacheBump) {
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
  ) {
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
        note:
          delta > 0 ? `Stock added (+${delta})` : `Stock removed (${delta})`,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        meta: { delta },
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
    const { search, status, storeId, limit = 50, offset = 0 } = query;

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
            // optional filters:
            ...(status ? [eq(products.status, status)] : []),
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
          lowStock: available - reserved <= safetyStock,
        };
      });
    });
  }

  // Thin filter over getInventoryOverview's already-computed `lowStock` flag
  // (available - reserved <= safetyStock) — reuses its exact query/caching
  // instead of duplicating the join, so a chat/assistant tool (or anything
  // else) asking "what's low on stock" gets the same numbers the admin
  // inventory page already shows.
  async getLowStockItems(
    companyId: string,
    storeId: string,
    locationId?: string,
  ) {
    const rows = await this.getInventoryOverview(companyId, {
      storeId,
      locationId,
      limit: 200,
    });

    return rows.filter((r) => r.lowStock);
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
      const sellable = available - reserved - safetyStock;
      if (sellable <= 0) {
        throw new BadRequestException(
          `Insufficient sellable stock to reserve.`,
        );
      }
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
        },
      })
      .execute();
  }

  async releaseOrderReservationsInTx(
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

      // decrement reserved
      await this.releaseReservationInTx(
        tx,
        companyId,
        orderId,
        r.locationId,
        r.productVariantId,
        qty,
        { refType: 'order', refId: orderId },
        { reservationId: r.id },
      );

      // mark reservation released
      await tx
        .update(inventoryReservations)
        .set({ status: 'released' as any })
        .where(
          and(
            eq(inventoryReservations.companyId, companyId),
            eq(inventoryReservations.id, r.id),
          ),
        )
        .execute();
    }
  }

  /**
   * General-purpose reservation expiry sweep. Finds every `reserved`
   * inventory_reservations row past its expiresAt (set by whichever flow
   * opted into a TTL — currently only WhatsApp checkout does), releases
   * the stock, and — scoped deliberately to pending_whatsapp orders only —
   * cancels the order too. Other flows that later start setting expiresAt
   * are still released here, but won't have their order auto-cancelled
   * unless explicitly added below, so this stays safe to extend.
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

    // de-dupe to one release pass per order (an order can reserve several
    // variant/location rows, all sharing the same expiresAt)
    const seen = new Set<string>();
    const orderRefs = expired.filter((r) => {
      const key = `${r.companyId}:${r.orderId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    for (const ref of orderRefs) {
      await this.db.transaction(async (tx) => {
        await this.releaseOrderReservationsInTx(tx, ref.companyId, ref.orderId);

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

        if (order?.status === 'pending_whatsapp') {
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
        }
      });
    }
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
  ) {
    if (!Number.isFinite(qty) || qty <= 0) return;

    const updated = await tx
      .update(inventoryItems)
      .set({
        reserved: sql<number>`${inventoryItems.reserved} - ${qty}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
          sql`${inventoryItems.reserved} >= ${qty}`,
        ),
      )
      .returning({ id: inventoryItems.id })
      .execute();

    if (updated.length === 0) {
      throw new BadRequestException(
        'Cannot release reservation (reserved too low).',
      );
    }

    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId,
      type: 'release',
      deltaReserved: -qty,
      ref: ref ?? null,
      note: 'Released reserved stock',
      meta,
    });

    // delete reservation row so reserveForOrderInTx doesn't read stale data
    await tx
      .delete(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.locationId, locationId),
          eq(inventoryReservations.productVariantId, productVariantId),
        ),
      )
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

    const updated = await tx
      .update(inventoryItems)
      .set({
        available: sql<number>`${inventoryItems.available} - ${qty}`,
        reserved: sql<number>`${inventoryItems.reserved} - ${qty}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.productVariantId, productVariantId),
          sql`${inventoryItems.reserved} >= ${qty}`,
          sql`${inventoryItems.available} >= ${qty}`,
        ),
      )
      .returning({ id: inventoryItems.id })
      .execute();

    if (updated.length === 0) {
      throw new BadRequestException(
        'Cannot fulfill (insufficient reserved/available).',
      );
    }

    // ✅ ledger: fulfill reduces available and reserved
    await this.ledger.logInTx(tx, {
      companyId,
      locationId,
      productVariantId,
      type: 'fulfill',
      deltaAvailable: -qty,
      deltaReserved: -qty,
      ref: ref ?? null,
      note: 'Fulfilled reserved stock',
      meta,
    });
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
