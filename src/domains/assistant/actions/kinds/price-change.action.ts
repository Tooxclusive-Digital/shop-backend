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

/** Which price a card changes. */
type PriceField = 'regular' | 'sale' | 'cost';

type PriceChange = {
  variantId: string;
  productId: string;
  /** The field's value when the card was made, and what it becomes.
   * null: no sale or cost price. */
  before: string | null;
  after: string | null;
};

type PriceParams = { field?: PriceField; changes: PriceChange[] };

// A change bigger than this gets a warning on the card (plan §2, limits).
const BIG_CHANGE = 0.5;

const FIELD_LABEL: Record<PriceField, string> = {
  regular: 'prices',
  sale: 'sale prices',
  cost: 'cost prices',
};

type VariantRow = {
  variantId: string;
  productId: string;
  variantTitle: string | null;
  regularPrice: string;
  salePrice: string | null;
  costPrice: string | null;
  currency: string;
  productName: string;
};

const valueOf = (r: VariantRow, field: PriceField) =>
  field === 'regular'
    ? r.regularPrice
    : field === 'sale'
      ? r.salePrice
      : r.costPrice;

const norm = (v: string | null | undefined) =>
  v === null || v === undefined || v === '' ? null : toPriceString(Number(v));

/**
 * Prices on variants: the regular price (by a percentage, an amount, or one
 * price), the sale price (a percentage off, one price, or ending the sale)
 * and the cost price. Runs through VariantsService.updateVariant, as the
 * product page's price cells do.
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
    const field: PriceField =
      args.field === 'sale' || args.field === 'cost' ? args.field : 'regular';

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
    if (!ids.length) {
      return {
        error:
          'Say which products: pass productIds (or variantIds) from get_products or the rows the merchant ticked.',
      };
    }

    const percent = numberArg(args.percent);
    const amount = numberArg(args.amount);
    const price = numberArg(args.price);
    const percentOff = numberArg(args.percentOff);
    const clear = args.clear === true;

    const how = (
      [
        ['percent', percent],
        ['amount', amount],
        ['price', price],
        ['percentOff', percentOff],
        ['clear', clear ? 1 : undefined],
      ] as const
    ).filter(([, v]) => v !== undefined);
    if (how.length !== 1) {
      return {
        error:
          'Give exactly one of percent, amount, price, percentOff (sale price only) or clear (sale or cost price only).',
      };
    }
    const mode = how[0][0];
    if (field === 'regular' && (mode === 'percentOff' || mode === 'clear')) {
      return {
        error:
          'For the regular price give percent, amount or price. A discount off the regular price is a sale price: field "sale" with percentOff.',
      };
    }
    if (field === 'sale' && (mode === 'percent' || mode === 'amount')) {
      return {
        error:
          'For a sale price give percentOff (off the regular price), price, or clear to end the sale.',
      };
    }
    if (field === 'cost' && mode === 'percentOff') {
      return {
        error: 'For a cost price give percent, amount, price or clear.',
      };
    }
    if (mode === 'percentOff' && !(percentOff! > 0 && percentOff! < 100)) {
      return { error: 'percentOff must be between 0 and 100.' };
    }

    const picked: VariantRow[] = await this.db
      .select({
        variantId: productVariants.id,
        productId: productVariants.productId,
        variantTitle: productVariants.title,
        regularPrice: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
        costPrice: productVariants.costPrice,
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
    let costAbovePrice = 0;
    let noCost = 0;
    for (const r of picked) {
      const label =
        (variantsPerProduct.get(r.productId) ?? 0) > 1 && r.variantTitle
          ? `${r.productName} · ${r.variantTitle}`
          : r.productName;
      const regular = Number(r.regularPrice);
      const before = norm(valueOf(r, field));

      let after: string | null;
      if (mode === 'clear') {
        after = null;
      } else if (mode === 'percentOff') {
        after = toPriceString(regular * (1 - percentOff! / 100));
      } else if (mode === 'price') {
        after = toPriceString(price!);
      } else {
        // percent or amount, on the field's current value
        if (before === null) {
          // A cost price that was never set has nothing to move from.
          noCost++;
          continue;
        }
        const from = Number(before);
        after = toPriceString(
          mode === 'percent' ? from * (1 + percent! / 100) : from + amount!,
        );
      }

      if (after !== null && !(Number(after) > 0)) {
        return {
          error: `That would make ${label}'s ${field === 'regular' ? 'price' : `${field} price`} ${money(after, r.currency)}. Prices must stay above zero.`,
        };
      }
      if (field === 'sale' && after !== null && Number(after) >= regular) {
        return {
          error: `A sale price must be below the regular price: ${label} is ${money(regular, r.currency)}.`,
        };
      }
      if (after === before) continue;

      if (field === 'regular') {
        const from = Number(before);
        if (from > 0 && Math.abs(Number(after) - from) / from > BIG_CHANGE) {
          big++;
        }
        if (r.salePrice !== null && r.salePrice !== undefined) onSale++;
      }
      if (field === 'sale' && after !== null && Number(after) < regular / 2) {
        big++;
      }
      if (field === 'cost' && after !== null && Number(after) >= regular) {
        costAbovePrice++;
      }

      changes.push({
        variantId: r.variantId,
        productId: r.productId,
        before,
        after,
        label,
        currency: r.currency,
      });
    }

    if (!changes.length) {
      return {
        error: noCost
          ? "Those items have no cost price yet, so there's nothing to change by a percentage or amount: give the cost price instead."
          : `Those ${FIELD_LABEL[field]} are already at that figure.`,
      };
    }

    const currency = changes[0].currency;
    const title =
      field === 'sale'
        ? mode === 'clear'
          ? 'End the sale'
          : mode === 'percentOff'
            ? `Put on sale: ${percentOff}% off`
            : `Set the sale price to ${money(price!, currency)}`
        : field === 'cost'
          ? mode === 'clear'
            ? 'Clear the cost price'
            : mode === 'price'
              ? `Set the cost price to ${money(price!, currency)}`
              : `${(mode === 'percent' ? percent! : amount!) >= 0 ? 'Raise' : 'Lower'} cost prices by ${mode === 'percent' ? `${Math.abs(percent!)}%` : money(Math.abs(amount!), currency)}`
          : mode === 'percent'
            ? `${percent! >= 0 ? 'Raise' : 'Lower'} prices by ${Math.abs(percent!)}%`
            : mode === 'amount'
              ? `${amount! >= 0 ? 'Raise' : 'Lower'} prices by ${money(Math.abs(amount!), currency)}`
              : `Set the price to ${money(price!, currency)}`;
    const productCount = new Set(changes.map((c) => c.productId)).size;

    const warnings: string[] = [];
    if (big) {
      warnings.push(
        field === 'sale'
          ? `${big === changes.length ? 'Every item' : `${big} items`} would be more than half off.`
          : `${big === changes.length ? 'Every price' : `${big} of these prices`} would change by more than half.`,
      );
    }
    if (onSale) {
      warnings.push(
        `${onSale === 1 ? '1 item has' : `${onSale} items have`} a sale price, which stays as it is.`,
      );
    }
    if (costAbovePrice) {
      warnings.push(
        `${costAbovePrice === 1 ? '1 item would cost' : `${costAbovePrice} items would cost`} as much as or more than it sells for.`,
      );
    }
    if (noCost) {
      warnings.push(
        `${noCost === 1 ? '1 item has' : `${noCost} items have`} no cost price yet, so ${noCost === 1 ? "it's" : "they're"} left out.`,
      );
    }

    const shown = (v: string | null, cur: string) =>
      v === null ? (field === 'sale' ? 'No sale' : 'None') : money(v, cur);
    const noun =
      field === 'regular'
        ? 'price'
        : field === 'sale'
          ? 'sale price'
          : 'cost price';

    return {
      title,
      params: {
        field,
        changes: changes.map(({ variantId, productId, before, after }) => ({
          variantId,
          productId,
          before,
          after,
        })),
      } satisfies PriceParams,
      preview: {
        summary: `${changes.length} ${changes.length === 1 ? noun : `${noun}s`} across ${productCount} ${productCount === 1 ? 'product' : 'products'}`,
        rows: changes.map((c) => ({
          label: c.label,
          before: shown(c.before, c.currency),
          after: shown(c.after, c.currency),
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
    const p = params as PriceParams;
    const field = p.field ?? 'regular';
    const current = await this.current(
      scope.companyId,
      p.changes.map((c) => c.variantId),
      field,
    );
    const moved = p.changes.filter(
      (c) => !current.has(c.variantId) || current.get(c.variantId) !== c.before,
    );
    if (moved.length) {
      throw new ActionRefused(
        `${moved.length === 1 ? 'A price' : `${moved.length} prices`} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }

    const applied: PriceChange[] = [];
    try {
      for (const c of p.changes) {
        await this.write(scope.companyId, c.variantId, field, c.after, actor);
        applied.push(c);
      }
    } catch (err) {
      // Put back what already changed, so a half-done card changes nothing.
      for (const c of applied) {
        await this.write(
          scope.companyId,
          c.variantId,
          field,
          c.before,
          actor,
        ).catch(() => undefined);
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
    const p = params as PriceParams;
    const field = p.field ?? 'regular';
    const current = await this.current(
      scope.companyId,
      p.changes.map((c) => c.variantId),
      field,
    );
    // A price someone has changed again since is theirs: left alone.
    let restored = 0;
    let skipped = 0;
    for (const c of p.changes) {
      if (!current.has(c.variantId) || current.get(c.variantId) !== c.after) {
        skipped++;
        continue;
      }
      await this.write(scope.companyId, c.variantId, field, c.before, actor);
      restored++;
    }
    return { restored, skipped };
  }

  // One field, through the product page's own update.
  private write(
    companyId: string,
    variantId: string,
    field: PriceField,
    value: string | null,
    actor: ActionActor,
  ) {
    const dto =
      field === 'regular'
        ? { regularPrice: value ?? undefined, removeSalePrice: false }
        : field === 'sale'
          ? value === null
            ? { removeSalePrice: true }
            : { salePrice: value, removeSalePrice: false }
          : { costPrice: value, removeSalePrice: false };
    return this.variants.updateVariant(
      companyId,
      variantId,
      dto,
      actor.user,
      actor.ip,
    );
  }

  private async current(
    companyId: string,
    variantIds: string[],
    field: PriceField,
  ) {
    const rows = await this.db
      .select({
        id: productVariants.id,
        regularPrice: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
        costPrice: productVariants.costPrice,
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
      rows.map((r) => [
        r.id,
        norm(
          field === 'regular'
            ? r.regularPrice
            : field === 'sale'
              ? r.salePrice
              : r.costPrice,
        ),
      ]),
    );
  }
}
