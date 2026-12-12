import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  productVariants,
  products,
  stockCountLines,
  stockCounts,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { InventoryStockService } from './inventory-stock.service';
import { InventoryLedgerService } from './inventory-ledger.service';

/** A line as the count page saves it: a number, or null to clear it. */
export type StockCountLineInput = {
  productVariantId: string;
  counted: number | null;
};

const PERSON = sql<
  string | null
>`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`;

/**
 * Stock counts: count what's on the shelves at one location, saving as
 * you go, then apply it. Applying sets each counted item's stock to the
 * count, as a count correction (meta.reason count_correction, so the
 * Stock Losses report sees shortfalls), and keeps what the system had,
 * for the Count Variance report. Items left uncounted keep their stock.
 *
 * What the system had is read when the count is applied, not when it
 * started, so a sale during the count shows as a variance: counting
 * while the location is quiet or closed gives the cleanest figures.
 */
@Injectable()
export class StockCountsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly stock: InventoryStockService,
    private readonly ledger: InventoryLedgerService,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  async list(companyId: string, opts: { storeId?: string } = {}) {
    const rows = await this.db
      .select({
        id: stockCounts.id,
        reference: stockCounts.reference,
        status: stockCounts.status,
        note: stockCounts.note,
        locationId: stockCounts.locationId,
        locationName: inventoryLocations.name,
        createdAt: stockCounts.createdAt,
        completedAt: stockCounts.completedAt,
        createdBy: PERSON,
        lines: sql<number>`(select count(*)::int from ${stockCountLines} l where l.count_id = ${stockCounts.id})`,
        // Applied counts only: lines off from what the system had, and by
        // how many units either way.
        off: sql<number>`(select count(*)::int from ${stockCountLines} l where l.count_id = ${stockCounts.id} and l.expected is not null and l.counted <> l.expected)`,
        variance: sql<number>`(select coalesce(sum(l.counted - l.expected), 0)::int from ${stockCountLines} l where l.count_id = ${stockCounts.id} and l.expected is not null)`,
      })
      .from(stockCounts)
      .leftJoin(
        inventoryLocations,
        eq(inventoryLocations.id, stockCounts.locationId),
      )
      .leftJoin(users, eq(users.id, stockCounts.createdBy))
      .where(
        and(
          eq(stockCounts.companyId, companyId),
          opts.storeId ? eq(stockCounts.storeId, opts.storeId) : undefined,
        ),
      )
      .orderBy(desc(stockCounts.createdAt))
      .limit(200);
    return rows;
  }

  async get(companyId: string, countId: string) {
    const count = await this.loadCount(companyId, countId);
    const [location] = await this.db
      .select({ name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(eq(inventoryLocations.id, count.locationId));
    const people = await this.namesOf(
      [count.createdBy, count.completedBy].filter((v): v is string => !!v),
    );

    const lines = await this.db
      .select({
        productVariantId: stockCountLines.productVariantId,
        productName: products.name,
        variantTitle: productVariants.title,
        sku: productVariants.sku,
        counted: stockCountLines.counted,
        expected: stockCountLines.expected,
        unitCost: stockCountLines.unitCost,
        // While open: what the system has now, for the count page.
        onHand: inventoryItems.available,
        updatedAt: stockCountLines.updatedAt,
      })
      .from(stockCountLines)
      .leftJoin(
        productVariants,
        eq(productVariants.id, stockCountLines.productVariantId),
      )
      .leftJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(
        inventoryItems,
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, count.locationId),
          eq(inventoryItems.productVariantId, stockCountLines.productVariantId),
        ),
      )
      .where(eq(stockCountLines.countId, count.id))
      .orderBy(products.name, productVariants.title);

    return {
      ...count,
      locationName: location?.name ?? null,
      createdByName: count.createdBy ? people.get(count.createdBy) : null,
      completedByName: count.completedBy ? people.get(count.completedBy) : null,
      lines: lines.map((l) => ({
        ...l,
        onHand: l.onHand == null ? 0 : Number(l.onHand),
        unitCost: l.unitCost == null ? null : Number(l.unitCost),
      })),
    };
  }

  async create(
    companyId: string,
    user: User,
    input: { locationId: string; note?: string | null },
  ) {
    const location = await this.db.query.inventoryLocations.findFirst({
      columns: { id: true, storeId: true, isActive: true },
      where: (f, { and, eq }) =>
        and(eq(f.companyId, companyId), eq(f.id, input.locationId)),
    });
    if (!location) throw new NotFoundException('Location not found');
    if (location.isActive === false) {
      throw new BadRequestException("This location isn't active.");
    }

    // The next SC- number. The unique index catches two at once; the
    // second tries the number after.
    for (let attempt = 0; attempt < 3; attempt++) {
      const [{ next }] = await this.db
        .select({
          next: sql<number>`coalesce(max(nullif(regexp_replace(${stockCounts.reference}, '\\D', '', 'g'), '')::int), 0) + 1 + ${attempt}`,
        })
        .from(stockCounts)
        .where(eq(stockCounts.companyId, companyId));
      const reference = `SC-${String(next).padStart(4, '0')}`;
      const [created] = await this.db
        .insert(stockCounts)
        .values({
          companyId,
          storeId: location.storeId,
          locationId: location.id,
          reference,
          note: input.note?.trim() || null,
          createdBy: user.id,
        })
        .onConflictDoNothing()
        .returning();
      if (created) {
        await this.cache.bumpCompanyVersion(companyId);
        return created;
      }
    }
    throw new BadRequestException('Could not start the count. Try again.');
  }

  /**
   * Saves counted figures while the count is open. A null clears an item
   * (counted by mistake); a number replaces what was there.
   */
  async saveLines(
    companyId: string,
    user: User,
    countId: string,
    lines: StockCountLineInput[],
  ) {
    const count = await this.loadCount(companyId, countId);
    this.assertOpen(count);
    await this.writeLines(this.db, companyId, user, count.id, lines);
    return this.get(companyId, countId);
  }

  /** Applies the count: each counted item's stock becomes the count. */
  async complete(companyId: string, user: User, ip: string, countId: string) {
    const summary = await this.db.transaction(async (tx) => {
      const [count] = await tx
        .select()
        .from(stockCounts)
        .where(
          and(
            eq(stockCounts.companyId, companyId),
            eq(stockCounts.id, countId),
          ),
        )
        .for('update');
      if (!count) throw new NotFoundException('Count not found');
      this.assertOpen(count);
      return this.applyInTx(tx as unknown as db, companyId, user, ip, count);
    });

    await this.cache.bumpCompanyVersion(companyId);
    await this.audit.logAction({
      action: 'update',
      entity: 'stock_count',
      entityId: countId,
      userId: user.id,
      ipAddress: ip,
      details: 'Completed a stock count',
      changes: { companyId, countId, ...summary },
    });
    return this.get(companyId, countId);
  }

  async cancel(companyId: string, user: User, countId: string) {
    const count = await this.loadCount(companyId, countId);
    this.assertOpen(count);
    await this.db
      .update(stockCounts)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(stockCounts.id, count.id));
    await this.cache.bumpCompanyVersion(companyId);
    return this.get(companyId, countId);
  }

  /**
   * A count started, filled in and applied in one go: the app's count,
   * which counts on the phone and sends it when done.
   */
  async countNow(
    companyId: string,
    user: User,
    ip: string,
    input: {
      locationId: string;
      note?: string | null;
      lines: StockCountLineInput[];
    },
  ) {
    if (!input.lines.some((l) => l.counted != null)) {
      throw new BadRequestException('Count at least one item.');
    }
    const count = await this.create(companyId, user, input);
    try {
      await this.writeLines(this.db, companyId, user, count.id, input.lines);
      return await this.complete(companyId, user, ip, count.id);
    } catch (err) {
      // Nothing was applied: leave no half-made count behind.
      await this.db.delete(stockCounts).where(eq(stockCounts.id, count.id));
      throw err;
    }
  }

  // ------------------------------------------------------------ helpers

  private async applyInTx(
    tx: db,
    companyId: string,
    user: User,
    ip: string,
    count: typeof stockCounts.$inferSelect,
  ) {
    const lines = await tx
      .select({
        id: stockCountLines.id,
        productVariantId: stockCountLines.productVariantId,
        counted: stockCountLines.counted,
        unitCost: productVariants.costPrice,
      })
      .from(stockCountLines)
      .leftJoin(
        productVariants,
        eq(productVariants.id, stockCountLines.productVariantId),
      )
      .where(eq(stockCountLines.countId, count.id));
    if (!lines.length) {
      throw new BadRequestException('Count at least one item first.');
    }

    let changed = 0;
    let variance = 0;
    for (const line of lines) {
      const [row] = await tx
        .select({ available: inventoryItems.available })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.locationId, count.locationId),
            eq(inventoryItems.productVariantId, line.productVariantId),
          ),
        )
        .for('update');
      const before = Number(row?.available ?? 0);
      const delta = line.counted - before;

      if (delta !== 0) {
        await this.stock.adjustInventoryInTx(
          tx,
          companyId,
          line.productVariantId,
          count.locationId,
          delta,
        );
        await this.ledger.logInTx(tx, {
          companyId,
          locationId: count.locationId,
          productVariantId: line.productVariantId,
          type: 'adjustment',
          deltaAvailable: delta,
          ref: { refType: 'stock_count', refId: count.id },
          note: `Stock count ${count.reference}: counted ${line.counted}, had ${before}`,
          actorUserId: user.id,
          ipAddress: ip,
          meta: {
            reason: 'count_correction',
            countId: count.id,
            before,
            after: line.counted,
            delta,
          },
        });
        changed += 1;
        variance += delta;
      }

      await tx
        .update(stockCountLines)
        .set({ expected: before, unitCost: line.unitCost ?? null })
        .where(eq(stockCountLines.id, line.id));
    }

    await tx
      .update(stockCounts)
      .set({
        status: 'completed',
        completedBy: user.id,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(stockCounts.id, count.id));

    return { lines: lines.length, changed, variance };
  }

  private async writeLines(
    tx: db,
    companyId: string,
    user: User,
    countId: string,
    lines: StockCountLineInput[],
  ) {
    for (const l of lines) {
      if (
        l.counted != null &&
        (!Number.isInteger(l.counted) || l.counted < 0)
      ) {
        throw new BadRequestException('Counts are whole numbers, 0 or more.');
      }
    }
    const ids = [...new Set(lines.map((l) => l.productVariantId))];
    if (!ids.length) return;

    // Only this company's items.
    const known = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, ids),
        ),
      );
    const ok = new Set(known.map((v) => v.id));
    const unknown = ids.find((id) => !ok.has(id));
    if (unknown) throw new BadRequestException(`Unknown item (${unknown}).`);

    const clear = lines
      .filter((l) => l.counted == null)
      .map((l) => l.productVariantId);
    if (clear.length) {
      await tx
        .delete(stockCountLines)
        .where(
          and(
            eq(stockCountLines.countId, countId),
            inArray(stockCountLines.productVariantId, clear),
          ),
        );
    }

    const set = lines.filter(
      (l): l is { productVariantId: string; counted: number } =>
        l.counted != null,
    );
    if (set.length) {
      await tx
        .insert(stockCountLines)
        .values(
          set.map((l) => ({
            countId,
            productVariantId: l.productVariantId,
            counted: l.counted,
            countedBy: user.id,
          })),
        )
        .onConflictDoUpdate({
          target: [stockCountLines.countId, stockCountLines.productVariantId],
          set: {
            counted: sql`excluded.counted`,
            countedBy: sql`excluded.counted_by`,
            updatedAt: new Date(),
          },
        });
    }
    await tx
      .update(stockCounts)
      .set({ updatedAt: new Date() })
      .where(eq(stockCounts.id, countId));
  }

  private async loadCount(companyId: string, countId: string) {
    const count = await this.db.query.stockCounts.findFirst({
      where: (f, { and, eq }) =>
        and(eq(f.companyId, companyId), eq(f.id, countId)),
    });
    if (!count) throw new NotFoundException('Count not found');
    return count;
  }

  private assertOpen(count: { status: string }) {
    if (count.status !== 'open') {
      throw new BadRequestException(
        count.status === 'completed'
          ? 'This count has already been applied.'
          : 'This count was cancelled.',
      );
    }
  }

  private async namesOf(ids: string[]) {
    const names = new Map<string, string | null>();
    if (!ids.length) return names;
    const rows = await this.db
      .select({ id: users.id, name: PERSON })
      .from(users)
      .where(inArray(users.id, ids));
    for (const r of rows) names.set(r.id, r.name);
    return names;
  }
}
