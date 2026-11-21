import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  MAX_ACTION_ROWS,
  Prepared,
  isUuid,
  numberArg,
} from '../action.types';

type StockChange = {
  variantId: string;
  productId: string;
  /** Available at the location when the card was made, and the change. */
  before: number;
  delta: number;
};

type StockParams = {
  locationId: string;
  locationName: string;
  reason: string;
  changes: StockChange[];
};

/**
 * Stock at one location, with the reason the merchant gave. Runs through
 * InventoryStockService.adjustInventoryLevel, as the Inventory page's
 * adjust does: a ledger movement noting the reason, and never below zero.
 * Only at the person's own locations (LocationAccessService).
 */
@Injectable()
export class StockAdjustmentAction implements ActionKind {
  readonly kind = 'stock_adjustment';
  readonly entity = 'inventory_item';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_stock_adjustment;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly stock: InventoryStockService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const reason = String(args.reason ?? '')
      .trim()
      .slice(0, 200);
    if (!reason) {
      return {
        error:
          'Ask the merchant why the stock is changing (a recount, damaged, found stock…); the reason is recorded with the movement.',
      };
    }

    // A made-up id ("lekki-showroom-id") is said to be one, so the model
    // looks it up rather than being asked which location again.
    if (
      args.locationId !== undefined &&
      args.locationId !== null &&
      args.locationId !== '' &&
      !isUuid(args.locationId)
    ) {
      return {
        error: `"${String(args.locationId).slice(0, 60)}" isn't a location id. Use the locationId from get_stock_by_sku or get_locations; never make one up.`,
      };
    }
    const location = await this.pickLocation(args.locationId, scope);
    if ('error' in location) return location;

    try {
      await this.locationAccess.assertCanActAt(
        { id: scope.userId, permissions: scope.permissions },
        undefined,
        location.id,
      );
    } catch {
      return {
        error: `This person can only change stock at their own locations, and ${location.name} isn't one of them.`,
      };
    }

    const items = Array.isArray(args.items) ? args.items.slice(0, 200) : [];
    if (!items.length) {
      return {
        error:
          'Pass items: each with a variantId (or a productId with one variant) and either delta (e.g. -2) or setTo (the new count).',
      };
    }
    if (items.length > MAX_ACTION_ROWS) {
      return {
        error: `One change can cover at most ${MAX_ACTION_ROWS} items. Ask the merchant to narrow it down.`,
      };
    }

    for (const raw of items) {
      const item = (raw ?? {}) as Record<string, unknown>;
      for (const key of ['variantId', 'productId'] as const) {
        const v = item[key];
        if (v !== undefined && v !== null && v !== '' && !isUuid(v)) {
          return {
            error: `"${String(v).slice(0, 60)}" isn't a ${key}. Look the item up with get_stock_by_sku and pass its ids; never make one up.`,
          };
        }
      }
    }

    const wanted = items.map((raw) => {
      const item = (raw ?? {}) as Record<string, unknown>;
      return {
        variantId: isUuid(item.variantId) ? String(item.variantId) : null,
        productId: isUuid(item.productId) ? String(item.productId) : null,
        delta: numberArg(item.delta),
        setTo: numberArg(item.setTo),
      };
    });

    const variantIds = wanted.flatMap((w) =>
      w.variantId ? [w.variantId] : [],
    );
    const productIds = wanted.flatMap((w) =>
      !w.variantId && w.productId ? [w.productId] : [],
    );

    // A product id sent as a variantId still finds its product: ids are
    // unique across tables, and the model mixes them up.
    const lookUp = [
      ...new Set([
        ...productIds,
        ...variantIds,
        ...(await this.productsOf(variantIds, scope)),
      ]),
    ];
    if (!lookUp.length) {
      return {
        error:
          'None of those items are in this store. Look them up again with get_products or get_stock_by_sku.',
      };
    }

    const variantRows = await this.db
      .select({
        variantId: productVariants.id,
        productId: productVariants.productId,
        variantTitle: productVariants.title,
        productName: products.name,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, scope.companyId),
          eq(products.storeId, scope.storeId),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
          inArray(productVariants.productId, lookUp),
        ),
      )
      .execute();

    const variantsOfProduct = new Map<string, typeof variantRows>();
    for (const r of variantRows) {
      const list = variantsOfProduct.get(r.productId) ?? [];
      list.push(r);
      variantsOfProduct.set(r.productId, list);
    }

    const resolved: (typeof variantRows)[number][] = [];
    for (const w of wanted) {
      const asVariant = w.variantId
        ? variantRows.find((r) => r.variantId === w.variantId)
        : undefined;
      if (asVariant) {
        resolved.push(asVariant);
        continue;
      }
      const productId = w.productId ?? w.variantId;
      if (!productId) {
        return { error: 'Each item needs a variantId or a productId.' };
      }
      const list = variantsOfProduct.get(productId) ?? [];
      if (!list.length) {
        return {
          error: `${productId} isn't a product or variant in this store. Look it up with get_stock_by_sku.`,
        };
      }
      if (list.length > 1) {
        return {
          error: `${list[0].productName} has ${list.length} variants; ask which, then pass its variantId: ${list
            .map((v) => `${v.variantTitle ?? 'Default'} (${v.variantId})`)
            .join(', ')}.`,
        };
      }
      resolved.push(list[0]);
    }

    const levels = await this.levels(
      scope.companyId,
      location.id,
      resolved.map((r) => r.variantId),
    );
    const reserved = await this.reservedAt(
      scope.companyId,
      location.id,
      resolved.map((r) => r.variantId),
    );

    const changes: (StockChange & { label: string })[] = [];
    const heldShort: string[] = [];
    let emptied = 0;
    for (let i = 0; i < resolved.length; i++) {
      const r = resolved[i];
      const w = wanted[i];
      if (changes.some((c) => c.variantId === r.variantId)) {
        return {
          error: `${r.productName} is listed twice; give it once with the total change.`,
        };
      }
      const before = levels.get(r.variantId) ?? 0;
      const raw =
        w.setTo !== undefined
          ? w.setTo - before
          : w.delta !== undefined
            ? w.delta
            : undefined;
      if (raw === undefined || !Number.isInteger(raw)) {
        return {
          error: `Give a whole-number delta or setTo for ${r.productName}.`,
        };
      }
      if (raw === 0) continue;
      const after = before + raw;
      const label =
        (variantsOfProduct.get(r.productId)?.length ?? 0) > 1 && r.variantTitle
          ? `${r.productName} · ${r.variantTitle}`
          : r.productName;
      if (after < 0) {
        return {
          error: `${label} has ${before} at ${location.name}; it can't go below zero.`,
        };
      }
      if (after === 0) emptied++;
      const held = reserved.get(r.variantId) ?? 0;
      if (after < held) heldShort.push(`${label} (${held} held)`);
      changes.push({
        variantId: r.variantId,
        productId: r.productId,
        before,
        delta: raw,
        label,
      });
    }

    if (!changes.length) {
      return { error: 'Those counts are already right.' };
    }

    return {
      title: `Adjust stock at ${location.name}`,
      params: {
        locationId: location.id,
        locationName: location.name,
        reason,
        changes: changes.map(({ variantId, productId, before, delta }) => ({
          variantId,
          productId,
          before,
          delta,
        })),
      } satisfies StockParams,
      preview: {
        // On hand: the physical count, which adjusting changes. What's free
        // to sell (inStock) is that less what's held for orders.
        summary: `On hand · ${changes.length} ${changes.length === 1 ? 'item' : 'items'} · Reason: ${reason}`,
        rows: changes.map((c) => ({
          label: c.label,
          before: String(c.before),
          after: `${c.before + c.delta} (${c.delta > 0 ? '+' : ''}${c.delta})`,
          href: `/products/${c.productId}`,
        })),
        warnings: [
          ...(emptied
            ? [
                `${emptied === 1 ? '1 item' : `${emptied} items`} will be out of stock at ${location.name}.`,
              ]
            : []),
          ...(heldShort.length
            ? [`Fewer than are held for orders: ${heldShort.join(', ')}.`]
            : []),
        ],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as StockParams;
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      p.locationId,
    );
    const current = await this.levels(
      scope.companyId,
      p.locationId,
      p.changes.map((c) => c.variantId),
    );
    const moved = p.changes.filter(
      (c) => (current.get(c.variantId) ?? 0) !== c.before,
    );
    if (moved.length) {
      throw new ActionRefused(
        `Stock moved at ${p.locationName} since this card was made (${moved.length === 1 ? '1 item' : `${moved.length} items`}), so nothing was changed. Ask again for a fresh card.`,
      );
    }

    const note = `${p.reason} (via AI Assistant)`;
    const applied: StockChange[] = [];
    try {
      for (const c of p.changes) {
        await this.stock.adjustInventoryLevel(
          scope.companyId,
          c.variantId,
          p.locationId,
          c.delta,
          actor.user,
          actor.ip,
          { note },
        );
        applied.push(c);
      }
    } catch (err) {
      for (const c of applied) {
        await this.stock
          .adjustInventoryLevel(
            scope.companyId,
            c.variantId,
            p.locationId,
            -c.delta,
            actor.user,
            actor.ip,
            { note: `Reversed: ${note}` },
          )
          .catch(() => undefined);
      }
      throw err;
    }
    return { changed: applied.length };
  }

  async undo(
    params: Record<string, unknown>,
    _result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as StockParams;
    await this.locationAccess.assertCanActAt(
      actor.user,
      actor.userAgent,
      p.locationId,
    );
    const current = await this.levels(
      scope.companyId,
      p.locationId,
      p.changes.map((c) => c.variantId),
    );
    let restored = 0;
    let skipped = 0;
    for (const c of p.changes) {
      // Stock that has moved again since (a sale, a transfer) is left alone.
      if ((current.get(c.variantId) ?? 0) !== c.before + c.delta) {
        skipped++;
        continue;
      }
      await this.stock.adjustInventoryLevel(
        scope.companyId,
        c.variantId,
        p.locationId,
        -c.delta,
        actor.user,
        actor.ip,
        { note: `Undone: ${p.reason} (via AI Assistant)` },
      );
      restored++;
    }
    return { restored, skipped };
  }

  // The location named, or the store's only one.
  private async pickLocation(
    locationId: unknown,
    scope: ActionScope,
  ): Promise<{ id: string; name: string } | { error: string }> {
    const rows = await this.db
      .select({ id: inventoryLocations.id, name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, scope.companyId),
          eq(inventoryLocations.storeId, scope.storeId),
          eq(inventoryLocations.isActive, true),
        ),
      )
      .execute();
    if (isUuid(locationId)) {
      const found = rows.find((r) => r.id === String(locationId).trim());
      if (found) return found;
      return { error: "That location isn't one of this store's." };
    }
    if (rows.length === 1) return rows[0];
    if (!rows.length) return { error: 'This store has no active locations.' };
    return {
      error: `Ask which location, then pass its locationId: ${rows
        .map((r) => `${r.name} (${r.id})`)
        .join(', ')}.`,
    };
  }

  private async productsOf(variantIds: string[], scope: ActionScope) {
    if (!variantIds.length) return [];
    const rows = await this.db
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, scope.companyId),
          inArray(productVariants.id, variantIds),
        ),
      )
      .execute();
    return rows.map((r) => r.productId);
  }

  private async reservedAt(
    companyId: string,
    locationId: string,
    variantIds: string[],
  ) {
    if (!variantIds.length) return new Map<string, number>();
    const rows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        reserved: inventoryItems.reserved,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          inArray(inventoryItems.productVariantId, variantIds),
        ),
      )
      .execute();
    return new Map(rows.map((r) => [r.variantId, r.reserved]));
  }

  private async levels(
    companyId: string,
    locationId: string,
    variantIds: string[],
  ) {
    if (!variantIds.length) return new Map<string, number>();
    const rows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          inArray(inventoryItems.productVariantId, variantIds),
        ),
      )
      .execute();
    return new Map(rows.map((r) => [r.variantId, r.available]));
  }
}
