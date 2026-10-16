import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  dealActivities,
  dealProducts,
  deals,
  inventoryItems,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { automaticValue, valueQuote } from './deal-value';
import { lineName } from './deal-line-name';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import { DealProductInput } from './inputs';
import { STALE_DEAL_MESSAGE } from './deal-moves.service';

const MAX_LINES = 50;
const MAX_QUANTITY = 100_000;

export type DealLine = {
  productId: string | null;
  variantId: string | null;
  name: string;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  position: number;
};

/**
 * The price a quote would use today: the sale price when there is one,
 * else the regular price. Catalogue prices are naira in numeric(10,2);
 * deals hold kobo.
 */
export function catalogPriceMinor(variant: {
  regularPrice: string | null;
  salePrice: string | null;
}): number {
  const sale = Number(variant.salePrice ?? 0);
  const naira = sale > 0 ? sale : Number(variant.regularPrice ?? 0);
  return Math.round(naira * 100);
}

/** "Oak king bed — Queen" for a variant, the product name for a simple one. */
export { lineName } from './deal-line-name';

export function linesTotal(
  lines: Pick<DealLine, 'quantity' | 'unitPriceMinor'>[],
) {
  return lines.reduce((t, l) => t + l.quantity * l.unitPriceMinor, 0);
}

/** "2 × Oak king bed, 1 × Mattress" for the timeline. */
export function linesSummary(lines: Pick<DealLine, 'quantity' | 'name'>[]) {
  if (!lines.length) return 'nothing';
  return lines.map((l) => `${l.quantity} × ${l.name}`).join(', ');
}

/** A deal's name from what's in it, when nobody typed one. */
export function titleFromLines(lines: Pick<DealLine, 'name'>[]) {
  if (!lines.length) return null;
  const first = lines[0].name;
  const title =
    lines.length === 1 ? first : `${first} and ${lines.length - 1} more`;
  return title.slice(0, 160);
}

@Injectable()
export class DealProductsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly auditService: AuditLogService,
  ) {}

  /**
   * Turns what was picked into deal lines. Catalogue items must be from
   * the deal's own store; their price is copied in unless one was given.
   * A written-in line needs a name, and its price is whatever was typed.
   */
  async buildLines(
    tx: TxOrDb,
    companyId: string,
    storeId: string,
    items: DealProductInput[],
  ): Promise<DealLine[]> {
    if (items.length > MAX_LINES) {
      throw new BadRequestException(`Add up to ${MAX_LINES} products`);
    }
    for (const it of items) {
      if (
        !Number.isInteger(it.quantity) ||
        it.quantity < 1 ||
        it.quantity > MAX_QUANTITY
      ) {
        throw new BadRequestException('Each quantity must be 1 or more');
      }
      const price = it.unitPriceMinor;
      if (
        price !== undefined &&
        price !== null &&
        (!Number.isSafeInteger(price) || price < 0)
      ) {
        throw new BadRequestException('A price must be zero or more');
      }
    }

    const variantIds = [
      ...new Set(items.map((i) => i.variantId).filter(Boolean)),
    ] as string[];
    const variants = variantIds.length
      ? await tx
          .select({
            id: productVariants.id,
            productId: productVariants.productId,
            storeId: productVariants.storeId,
            title: productVariants.title,
            sku: productVariants.sku,
            regularPrice: productVariants.regularPrice,
            salePrice: productVariants.salePrice,
            productName: products.name,
          })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(
            and(
              inArray(productVariants.id, variantIds),
              eq(productVariants.companyId, companyId),
            ),
          )
          .execute()
      : [];
    const byId = new Map(variants.map((v: any) => [v.id, v]));

    return items.map((it, position) => {
      if (it.variantId) {
        const v: any = byId.get(it.variantId);
        if (!v || v.storeId !== storeId) {
          throw new BadRequestException(
            "One of those products isn't in this store",
          );
        }
        return {
          productId: v.productId,
          variantId: v.id,
          name: lineName(v.productName, v.title),
          sku: v.sku ?? null,
          quantity: it.quantity,
          unitPriceMinor: it.unitPriceMinor ?? catalogPriceMinor(v),
          position,
        };
      }

      const name = (it.name ?? '').trim().replace(/\s+/g, ' ');
      if (!name) {
        throw new BadRequestException(
          'Name anything that isn’t from the catalogue',
        );
      }
      return {
        productId: null,
        variantId: null,
        name: name.slice(0, 200),
        sku: null,
        quantity: it.quantity,
        unitPriceMinor: it.unitPriceMinor ?? 0,
        position,
      };
    });
  }

  async insertLines(
    tx: TxOrDb,
    companyId: string,
    dealId: string,
    lines: DealLine[],
  ) {
    if (!lines.length) return;
    await tx
      .insert(dealProducts)
      .values(lines.map((l) => ({ ...l, companyId, dealId })))
      .execute();
  }

  /**
   * A deal's lines with what the store has of each right now, and the
   * catalogue price today, so the page can say when prices have moved.
   */
  async listForDeal(dealId: string, storeId: string, tx: TxOrDb = this.db) {
    const rows = (await tx
      .select()
      .from(dealProducts)
      .where(eq(dealProducts.dealId, dealId))
      .orderBy(asc(dealProducts.position))
      .execute()) as (typeof dealProducts.$inferSelect)[];

    const variantIds = rows.map((r) => r.variantId).filter(Boolean) as string[];
    const [stock, prices] = variantIds.length
      ? await Promise.all([
          tx
            .select({
              variantId: inventoryItems.productVariantId,
              sellable: sql<string>`coalesce(sum(greatest(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}, 0)), 0)`,
            })
            .from(inventoryItems)
            .where(
              and(
                eq(inventoryItems.storeId, storeId),
                inArray(inventoryItems.productVariantId, variantIds),
              ),
            )
            .groupBy(inventoryItems.productVariantId)
            .execute(),
          tx
            .select({
              id: productVariants.id,
              regularPrice: productVariants.regularPrice,
              salePrice: productVariants.salePrice,
            })
            .from(productVariants)
            .where(inArray(productVariants.id, variantIds))
            .execute(),
        ])
      : [[], []];

    const stockBy = new Map(
      (stock as { variantId: string; sellable: string }[]).map((s) => [
        s.variantId,
        Number(s.sellable),
      ]),
    );
    const priceBy = new Map(
      (prices as any[]).map((p) => [p.id, catalogPriceMinor(p)]),
    );

    return rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      variantId: r.variantId,
      name: r.name,
      sku: r.sku,
      quantity: r.quantity,
      unitPriceMinor: Number(r.unitPriceMinor),
      lineTotalMinor: r.quantity * Number(r.unitPriceMinor),
      // Null for a written-in line, or a product since deleted.
      inStock: r.variantId ? (stockBy.get(r.variantId) ?? 0) : null,
      currentPriceMinor: r.variantId
        ? (priceBy.get(r.variantId) ?? null)
        : null,
    }));
  }

  /**
   * Replaces the deal's products in one go: what the editor shows is what
   * gets saved. A value that follows the products moves with them.
   */
  async replace(
    actor: DealActor,
    dealId: string,
    input: { version: number; items: DealProductInput[] },
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const deal = await this.lockForEdit(actor, dealId, input.version, tx);
      const before = (await tx
        .select()
        .from(dealProducts)
        .where(eq(dealProducts.dealId, deal.id))
        .orderBy(asc(dealProducts.position))
        .execute()) as (typeof dealProducts.$inferSelect)[];

      const lines = await this.buildLines(
        tx,
        deal.companyId,
        deal.storeId,
        input.items,
      );
      await tx
        .delete(dealProducts)
        .where(eq(dealProducts.dealId, deal.id))
        .execute();
      await this.insertLines(tx, deal.companyId, deal.id, lines);

      const now = new Date();
      const [updated] = await tx
        .update(deals)
        .set({
          // Lines are written by now, so this sees them; a priced quote
          // still wins over them (deal-value.ts).
          ...(deal.valueFollowsProducts
            ? { valueMinor: await automaticValue(tx, deal.id) }
            : {}),
          version: deal.version + 1,
          updatedAt: now,
        })
        .where(eq(deals.id, deal.id))
        .returning({ version: deals.version })
        .execute();

      await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: 'field_change',
          occurredAt: now,
          createdByUserId: actor.id,
          meta: {
            field: 'products',
            from: linesSummary(
              before.map((b) => ({ quantity: b.quantity, name: b.name })),
            ),
            to: linesSummary(lines),
          },
        })
        .execute();

      return { version: updated.version as number, lines };
    });

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Changed the products on a deal',
        changes: { companyId: actor.companyId, dealId, items: input.items },
      });
    }
    return result;
  }

  /** Brings catalogue lines up to today's prices. Written-in lines stay. */
  async refreshPrices(
    actor: DealActor,
    dealId: string,
    version: number,
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const deal = await this.lockForEdit(actor, dealId, version, tx);
      const lines = await this.listForDeal(deal.id, deal.storeId, tx);
      const stale = lines.filter(
        (l) =>
          l.currentPriceMinor !== null &&
          l.currentPriceMinor !== l.unitPriceMinor,
      );
      if (!stale.length) return { version: deal.version, changed: 0 };

      const now = new Date();
      for (const l of stale) {
        await tx
          .update(dealProducts)
          .set({ unitPriceMinor: l.currentPriceMinor!, updatedAt: now })
          .where(eq(dealProducts.id, l.id))
          .execute();
      }
      const fresh = lines.map((l) =>
        l.currentPriceMinor !== null
          ? { ...l, unitPriceMinor: l.currentPriceMinor }
          : l,
      );
      const [updated] = await tx
        .update(deals)
        .set({
          ...(deal.valueFollowsProducts
            ? { valueMinor: await automaticValue(tx, deal.id) }
            : {}),
          version: deal.version + 1,
          updatedAt: now,
        })
        .where(eq(deals.id, deal.id))
        .returning({ version: deals.version })
        .execute();
      await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: 'field_change',
          occurredAt: now,
          createdByUserId: actor.id,
          meta: {
            field: 'prices',
            from: linesTotal(lines),
            to: linesTotal(fresh),
          },
        })
        .execute();
      return { version: updated.version as number, changed: stale.length };
    });

    if (result.changed && user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'deal',
        entityId: dealId,
        userId: user.id,
        ipAddress: ip,
        details: 'Refreshed the prices on a deal',
        changes: { companyId: actor.companyId, dealId },
      });
    }
    return result;
  }

  private async lockForEdit(
    actor: DealActor,
    dealId: string,
    version: number,
    tx: TxOrDb,
  ) {
    const deal = await this.access.getVisibleDeal(actor, dealId, {
      tx,
      forUpdate: true,
    });
    if (deal.archivedAt) {
      throw new BadRequestException('Restore this deal to change it');
    }
    if (deal.version !== version) {
      throw new ConflictException(STALE_DEAL_MESSAGE);
    }
    // With a quote, the quote is the list: its lines, quantities and
    // prices flow to the deal (deal-value.ts), never the other way.
    const quote = await valueQuote(tx, deal.id);
    if (quote) {
      throw new BadRequestException(
        `This deal's products come from ${quote.quoteNumber ?? 'its quote'}. Change them on the quote.`,
      );
    }
    return deal;
  }
}
