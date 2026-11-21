import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { productVariants, products } from 'src/infrastructure/drizzle/schema';
import { VariantsService } from 'src/domains/catalog/services/variants.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  MAX_ACTION_ROWS,
  Prepared,
  isUuid,
  money,
  numberArg,
  toPriceString,
  uuidList,
} from '../action.types';

type PriceChange = {
  variantId: string;
  productId: string;
  /** The regular price when the card was made, and what it becomes. */
  before: string;
  after: string;
};

type PriceParams = { changes: PriceChange[] };

// A change bigger than this gets a warning on the card (plan §2, limits).
const BIG_CHANGE = 0.5;

/**
 * Regular prices: one product's, or several by a percentage or an amount.
 * Runs through VariantsService.updateVariant, as the product page's price
 * cell does. Sale prices are left as they are, and the card says so.
 */
@Injectable()
export class PriceChangeAction implements ActionKind {
  readonly kind = 'price_change';
  readonly entity = 'product_variant';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_price_change;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly variants: VariantsService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const notIds = [
      ...(Array.isArray(args.productIds) ? args.productIds : []),
      ...(Array.isArray(args.variantIds) ? args.variantIds : []),
    ].filter((v) => !isUuid(v));
    if (notIds.length) {
      return {
        error: `"${String(notIds[0]).slice(0, 60)}" isn't a product id. Look the products up with get_products and pass their ids; never make one up.`,
      };
    }
    const productIds = uuidList(args.productIds);
    const variantIds = uuidList(args.variantIds);
    // Ids are unique across tables, so each is matched as a product or a
    // variant, whichever list it came in: the model mixes them up.
    const ids = [...new Set([...productIds, ...variantIds])];
    if (!productIds.length && !variantIds.length) {
      return {
        error:
          'Say which products: pass productIds (or variantIds) from get_products or the rows the merchant ticked.',
      };
    }

    const percent = numberArg(args.percent);
    const amount = numberArg(args.amount);
    const price = numberArg(args.price);
    const given = [percent, amount, price].filter((v) => v !== undefined);
    if (given.length !== 1) {
      return {
        error:
          'Give exactly one of percent (e.g. 10 or -15), amount (e.g. 500 or -500) or price (the new price).',
      };
    }

    const picked = await this.db
      .select({
        variantId: productVariants.id,
        productId: productVariants.productId,
        variantTitle: productVariants.title,
        regularPrice: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
        currency: productVariants.currency,
        productName: products.name,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, scope.companyId),
          eq(products.companyId, scope.companyId),
          // Only this store's products, whatever ids the model sent.
          eq(products.storeId, scope.storeId),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
          or(
            inArray(productVariants.productId, ids),
            inArray(productVariants.id, ids),
          ),
        ),
      )
      .execute();

    if (!picked.length) {
      return {
        error:
          'None of those ids are products in this store. Look them up again with get_products.',
      };
    }
    if (picked.length > MAX_ACTION_ROWS) {
      return {
        error: `That's ${picked.length} variants; one change can cover at most ${MAX_ACTION_ROWS}. Ask the merchant to narrow it down.`,
      };
    }

    const variantsPerProduct = new Map<string, number>();
    for (const r of picked) {
      variantsPerProduct.set(
        r.productId,
        (variantsPerProduct.get(r.productId) ?? 0) + 1,
      );
    }

    const changes: (PriceChange & { label: string; currency: string })[] = [];
    let onSale = 0;
    let big = 0;
    for (const r of picked) {
      const before = Number(r.regularPrice);
      const next =
        percent !== undefined
          ? before * (1 + percent / 100)
          : amount !== undefined
            ? before + amount
            : price!;
      const after = Number(toPriceString(next));
      const label =
        (variantsPerProduct.get(r.productId) ?? 0) > 1 && r.variantTitle
          ? `${r.productName} · ${r.variantTitle}`
          : r.productName;

      if (!(after > 0)) {
        return {
          error: `That would make ${label} ${money(after, r.currency)}. Prices must stay above zero.`,
        };
      }
      if (after === before) continue;
      if (before > 0 && Math.abs(after - before) / before > BIG_CHANGE) big++;
      if (r.salePrice !== null && r.salePrice !== undefined) onSale++;

      changes.push({
        variantId: r.variantId,
        productId: r.productId,
        before: toPriceString(before),
        after: toPriceString(after),
        label,
        currency: r.currency,
      });
    }

    if (!changes.length) {
      return { error: 'Those prices are already at that figure.' };
    }

    const currency = changes[0].currency;
    const title =
      percent !== undefined
        ? `${percent >= 0 ? 'Raise' : 'Lower'} prices by ${Math.abs(percent)}%`
        : amount !== undefined
          ? `${amount >= 0 ? 'Raise' : 'Lower'} prices by ${money(Math.abs(amount), currency)}`
          : `Set the price to ${money(price!, currency)}`;
    const productCount = new Set(changes.map((c) => c.productId)).size;

    const warnings: string[] = [];
    if (big) {
      warnings.push(
        `${big === changes.length ? 'Every price' : `${big} of these prices`} would change by more than half.`,
      );
    }
    if (onSale) {
      warnings.push(
        `${onSale === 1 ? '1 item has' : `${onSale} items have`} a sale price, which stays as it is.`,
      );
    }

    return {
      title,
      params: {
        changes: changes.map(({ variantId, productId, before, after }) => ({
          variantId,
          productId,
          before,
          after,
        })),
      } satisfies PriceParams,
      preview: {
        summary: `${changes.length} ${changes.length === 1 ? 'price' : 'prices'} across ${productCount} ${productCount === 1 ? 'product' : 'products'}`,
        rows: changes.map((c) => ({
          label: c.label,
          before: money(c.before, c.currency),
          after: money(c.after, c.currency),
          href: `/products/${c.productId}`,
        })),
        warnings,
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const { changes } = params as PriceParams;
    const current = await this.currentPrices(
      scope.companyId,
      changes.map((c) => c.variantId),
    );
    const moved = changes.filter((c) => current.get(c.variantId) !== c.before);
    if (moved.length) {
      throw new ActionRefused(
        `${moved.length === 1 ? 'A price' : `${moved.length} prices`} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }

    const applied: PriceChange[] = [];
    try {
      for (const c of changes) {
        await this.variants.updateVariant(
          scope.companyId,
          c.variantId,
          { regularPrice: c.after, removeSalePrice: false },
          actor.user,
          actor.ip,
        );
        applied.push(c);
      }
    } catch (err) {
      // Put back what already changed, so a half-done card changes nothing.
      for (const c of applied) {
        await this.variants
          .updateVariant(
            scope.companyId,
            c.variantId,
            { regularPrice: c.before, removeSalePrice: false },
            actor.user,
            actor.ip,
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
    const { changes } = params as PriceParams;
    const current = await this.currentPrices(
      scope.companyId,
      changes.map((c) => c.variantId),
    );
    // A price someone has changed again since is theirs: left alone.
    let restored = 0;
    let skipped = 0;
    for (const c of changes) {
      if (current.get(c.variantId) !== c.after) {
        skipped++;
        continue;
      }
      await this.variants.updateVariant(
        scope.companyId,
        c.variantId,
        { regularPrice: c.before, removeSalePrice: false },
        actor.user,
        actor.ip,
      );
      restored++;
    }
    return { restored, skipped };
  }

  private async currentPrices(companyId: string, variantIds: string[]) {
    const rows = await this.db
      .select({
        id: productVariants.id,
        regularPrice: productVariants.regularPrice,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, variantIds),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();
    return new Map(
      rows.map((r) => [r.id, toPriceString(Number(r.regularPrice))]),
    );
  }
}
