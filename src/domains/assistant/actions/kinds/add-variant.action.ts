import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { VariantsService } from 'src/domains/catalog/services/variants.service';
import { OptionsService } from 'src/domains/catalog/services/options.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { pickLocation } from './locations';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  STOCK_PERMISSIONS,
  isUuid,
  money,
  numberArg,
  toPriceString,
} from '../action.types';

type OptionPick = {
  optionId: string;
  optionName: string;
  value: string;
  /** Not one of the option's values yet: added with the variant. */
  isNew: boolean;
  position: number;
};

type VariantParams = {
  productId: string;
  productName: string;
  title: string;
  picks: OptionPick[];
  regularPrice: string;
  salePrice: string | null;
  costPrice: string | null;
  stock: number;
  locationId: string | null;
  locationName: string | null;
};

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * Adds one variant to a product with options (Colour, Size…): the value
 * for each option, its price, and optionally its opening stock at a
 * location. A value the option doesn't have yet is added to it, as the
 * product page's options do. Only that one variant is made: the page's
 * "generate" would make every new combination. Runs through
 * OptionsService.createOptionValue, VariantsService.createVariant and
 * InventoryStockService.adjustInventoryLevel. Undo removes the variant
 * (and any value it added), if nothing has sold or moved since.
 */
@Injectable()
export class AddVariantAction implements ActionKind {
  readonly kind = 'add_variant';
  readonly entity = 'product_variant';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_add_variant;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly variants: VariantsService,
    private readonly options: OptionsService,
    private readonly stock: InventoryStockService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    if (!isUuid(args.productId)) {
      return {
        error: args.productId
          ? `"${String(args.productId).slice(0, 60)}" isn't a product id. Look the product up with get_products; never make one up.`
          : 'Pass the productId of the product the variant belongs to.',
      };
    }
    const product = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, scope.companyId),
        eq(products.storeId, scope.storeId),
        eq(products.id, String(args.productId).trim()),
        isNull(products.deletedAt),
      ),
      columns: { id: true, name: true, productType: true, storeId: true },
    });
    if (!product) return { error: "That product isn't in this store." };

    const opts = await this.db.query.productOptions.findMany({
      where: (f, { and: all, eq: is }) =>
        all(is(f.companyId, scope.companyId), is(f.productId, product.id)),
      with: { values: true },
    });
    const ordered = [...opts].sort((a, b) => a.position - b.position);
    if (product.productType !== 'variable' || !ordered.length) {
      return {
        error: `${product.name} has no options (like Colour or Size), so it can't take variants here. Options are added on the product page; tell the merchant that.`,
      };
    }

    // The value for each option: by option name, or in the options' order.
    const given = (args.options ?? {}) as Record<string, unknown>;
    const list = Array.isArray(args.values) ? args.values.map(String) : null;
    const picks: OptionPick[] = [];
    for (let i = 0; i < ordered.length; i++) {
      const opt = ordered[i];
      const byName = Object.entries(
        given && typeof given === 'object' ? given : {},
      ).find(([k]) => same(k, opt.name))?.[1];
      const raw = String(byName ?? list?.[i] ?? '').trim();
      if (!raw) {
        return {
          error: `Ask for the ${opt.name} of the new variant. ${product.name}'s options: ${ordered
            .map(
              (o) =>
                `${o.name} (${(o.values ?? []).map((v) => v.value).join(', ') || 'no values yet'})`,
            )
            .join('; ')}.`,
        };
      }
      if (raw.length > 60) {
        return {
          error: `"${raw.slice(0, 30)}…" is too long for an option value.`,
        };
      }
      const existing = (opt.values ?? []).find((v) => same(v.value, raw));
      picks.push({
        optionId: opt.id,
        optionName: opt.name,
        // An existing value keeps its own spelling.
        value: existing?.value ?? raw,
        isNew: !existing,
        position: opt.position,
      });
    }

    const live = await this.db
      .select({
        id: productVariants.id,
        title: productVariants.title,
        option1: productVariants.option1,
        option2: productVariants.option2,
        option3: productVariants.option3,
        regularPrice: productVariants.regularPrice,
        currency: productVariants.currency,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, scope.companyId),
          eq(productVariants.productId, product.id),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();
    const slot = (i: number) => picks[i]?.value ?? null;
    const clash = live.find(
      (v) =>
        same(v.option1, slot(0)) &&
        same(v.option2, slot(1)) &&
        same(v.option3, slot(2)),
    );
    const title = picks.map((p) => p.value).join(' / ');
    if (clash) {
      return {
        error: `${product.name} already has "${clash.title ?? title}" (variantId ${clash.id}). To change its price or stock, use the price or stock tools instead.`,
      };
    }

    const price = numberArg(args.price);
    if (price === undefined || !(price > 0)) {
      return {
        error: `Ask for the new variant's price${live.length ? ` (the others sell for ${money(live[0].regularPrice, live[0].currency)})` : ''}.`,
      };
    }
    const sale = numberArg(args.salePrice);
    if (sale !== undefined && !(sale > 0 && sale < price)) {
      return { error: 'A sale price must be above zero and below the price.' };
    }
    const cost = numberArg(args.costPrice);
    if (cost !== undefined && !(cost > 0)) {
      return { error: 'A cost price must be above zero.' };
    }

    const stockCount = numberArg(args.stock) ?? 0;
    if (!Number.isInteger(stockCount) || stockCount < 0) {
      return { error: 'stock must be a whole number, zero or more.' };
    }
    let location: { id: string; name: string } | null = null;
    if (stockCount > 0) {
      if (!STOCK_PERMISSIONS.every((p) => scope.permissions.includes(p))) {
        return {
          error:
            "This person's role can't set stock. Prepare the variant without stock, and say stock is added on the Inventory page.",
        };
      }
      const picked = await pickLocation(
        this.db,
        this.locationAccess,
        args.locationId,
        scope,
      );
      if ('error' in picked) return picked;
      location = picked;
    }

    const currency = live[0]?.currency ?? 'NGN';
    const rows = [
      { label: 'Variant', before: 'New', after: title },
      { label: 'Price', before: '—', after: money(price, currency) },
      ...(sale !== undefined
        ? [{ label: 'Sale price', before: '—', after: money(sale, currency) }]
        : []),
      ...(cost !== undefined
        ? [{ label: 'Cost price', before: '—', after: money(cost, currency) }]
        : []),
      ...(location
        ? [
            {
              label: `Stock at ${location.name}`,
              before: '—',
              after: String(stockCount),
            },
          ]
        : []),
    ].map((r) => ({ ...r, href: `/products/${product.id}` }));

    const added = picks.filter((p) => p.isNew);
    return {
      title: `Add "${title}" to ${product.name}`,
      params: {
        productId: product.id,
        productName: product.name,
        title,
        picks,
        regularPrice: toPriceString(price),
        salePrice: sale !== undefined ? toPriceString(sale) : null,
        costPrice: cost !== undefined ? toPriceString(cost) : null,
        stock: location ? stockCount : 0,
        locationId: location?.id ?? null,
        locationName: location?.name ?? null,
      } satisfies VariantParams,
      preview: {
        summary: `New variant · ${live.length} already on this product`,
        rows,
        warnings: added.length
          ? [
              `Adds ${added.map((a) => `"${a.value}" to ${a.optionName}`).join(' and ')}.`,
            ]
          : [],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as VariantParams;
    if (p.locationId) {
      await this.locationAccess.assertCanActAt(
        actor.user,
        actor.userAgent,
        p.locationId,
      );
      if (!STOCK_PERMISSIONS.every((x) => actor.user.permissions.includes(x))) {
        throw new ActionRefused("Your role can't set stock.");
      }
    }

    // Made by someone else since the card? Then nothing is added.
    const live = await this.db
      .select({
        option1: productVariants.option1,
        option2: productVariants.option2,
        option3: productVariants.option3,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, scope.companyId),
          eq(productVariants.productId, p.productId),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();
    const slot = (i: number) => p.picks[i]?.value ?? null;
    if (
      live.some(
        (v) =>
          same(v.option1, slot(0)) &&
          same(v.option2, slot(1)) &&
          same(v.option3, slot(2)),
      )
    ) {
      throw new ActionRefused(
        `"${p.title}" was added since this card was made, so nothing was changed.`,
      );
    }

    const createdValueIds: string[] = [];
    let variantId: string | null = null;
    try {
      for (const pick of p.picks.filter((x) => x.isNew)) {
        const opt = await this.db.query.productOptions.findFirst({
          where: (f, { and: all, eq: is }) =>
            all(is(f.companyId, scope.companyId), is(f.id, pick.optionId)),
          with: { values: true },
        });
        if (!opt)
          throw new ActionRefused(
            `${pick.optionName} was removed from the product.`,
          );
        if ((opt.values ?? []).some((v) => same(v.value, pick.value))) continue;
        const value = await this.options.createOptionValue(
          scope.companyId,
          pick.optionId,
          {
            value: pick.value,
            position:
              Math.max(0, ...(opt.values ?? []).map((v) => v.position ?? 0)) +
              1,
          },
          actor.user,
          actor.ip,
        );
        createdValueIds.push(value.id);
      }

      const variant = await this.variants.createVariant(
        scope.companyId,
        p.productId,
        {
          storeId: scope.storeId,
          title: p.title,
          option1: p.picks[0]?.value,
          option2: p.picks[1]?.value,
          option3: p.picks[2]?.value,
          regularPrice: p.regularPrice,
          ...(p.salePrice ? { salePrice: p.salePrice } : {}),
          ...(p.costPrice ? { costPrice: p.costPrice } : {}),
        },
        actor.user,
        actor.ip,
      );
      variantId = variant.id;

      if (p.stock > 0 && p.locationId) {
        await this.stock.adjustInventoryLevel(
          scope.companyId,
          variant.id,
          p.locationId,
          p.stock,
          actor.user,
          actor.ip,
          { note: 'Opening stock (via AI Assistant)' },
        );
      }
    } catch (err) {
      // Nothing half-made stays behind.
      if (variantId) {
        await this.variants
          .deleteVariant(scope.companyId, variantId, actor.user, actor.ip)
          .catch(() => undefined);
      }
      for (const id of createdValueIds) {
        await this.options
          .deleteOptionValue(scope.companyId, id, actor.user, actor.ip)
          .catch(() => undefined);
      }
      throw err;
    }

    return { variantId, createdValueIds };
  }

  async undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as VariantParams;
    const variantId = String(result.variantId ?? '');
    if (!variantId) throw new ActionRefused('There is no variant to remove.');

    // Its stock must be just what the card added: a sale or a move since
    // makes it the shop's, not the card's.
    const levels = await this.db
      .select({
        locationId: inventoryItems.locationId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, scope.companyId),
          eq(inventoryItems.productVariantId, variantId),
        ),
      )
      .execute();
    const moved = levels.some((l) =>
      l.locationId === p.locationId
        ? l.available !== p.stock || l.reserved !== 0
        : l.available !== 0 || l.reserved !== 0,
    );
    if (moved) {
      throw new ActionRefused(
        `"${p.title}" has sold or had stock moved since, so it stays. Remove it on the product page if you need to.`,
      );
    }

    if (p.stock > 0 && p.locationId) {
      await this.stock.adjustInventoryLevel(
        scope.companyId,
        variantId,
        p.locationId,
        -p.stock,
        actor.user,
        actor.ip,
        { note: 'Undone: opening stock (via AI Assistant)' },
      );
    }
    await this.variants.deleteVariant(
      scope.companyId,
      variantId,
      actor.user,
      actor.ip,
    );
    for (const id of (result.createdValueIds as string[] | undefined) ?? []) {
      await this.options
        .deleteOptionValue(scope.companyId, id, actor.user, actor.ip)
        .catch(() => undefined);
    }
    return { restored: 1, skipped: 0 };
  }
}
