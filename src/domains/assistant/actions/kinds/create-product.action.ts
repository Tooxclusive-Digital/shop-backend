import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  categories,
  inventoryItems,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { ProductsService } from 'src/domains/catalog/services/products.service';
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
  money,
  numberArg,
  toPriceString,
} from '../action.types';

type CreateParams = {
  name: string;
  description: string | null;
  status: 'active' | 'draft';
  regularPrice: string;
  salePrice: string | null;
  costPrice: string | null;
  categoryIds: string[];
  stock: number;
  locationId: string | null;
  locationName: string | null;
};

/**
 * A new simple product: one price, no options. Its name, price (and sale
 * or cost price), description, categories, Draft or Published, and its
 * opening stock at a location. Products with options (Colour, Size…) are
 * made on the Products page. Runs through ProductsService.createProduct,
 * then InventoryStockService.adjustInventoryLevel for the stock. Undo
 * removes the product, if nothing has sold or moved since.
 */
@Injectable()
export class CreateProductAction implements ActionKind {
  readonly kind = 'create_product';
  readonly entity = 'product';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_create_product;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly products: ProductsService,
    private readonly stock: InventoryStockService,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const name = String(args.name ?? '').trim();
    if (!name) return { error: "Ask for the new product's name." };
    if (name.length > 200) {
      return { error: 'A product name can be 200 characters at most.' };
    }
    const price = numberArg(args.price);
    if (price === undefined || !(price > 0)) {
      return { error: `Ask for ${name}'s price.` };
    }
    const sale = numberArg(args.salePrice);
    if (sale !== undefined && !(sale > 0 && sale < price)) {
      return { error: 'A sale price must be above zero and below the price.' };
    }
    const cost = numberArg(args.costPrice);
    if (cost !== undefined && !(cost > 0)) {
      return { error: 'A cost price must be above zero.' };
    }
    const status = args.status === 'active' ? 'active' : 'draft';
    const description =
      typeof args.description === 'string' && args.description.trim()
        ? args.description.trim().slice(0, 5000)
        : null;

    // Categories by name, as Collections lists them.
    const wanted = (Array.isArray(args.categories) ? args.categories : [])
      .map((v) => String(v ?? '').trim())
      .filter(Boolean)
      .slice(0, 10);
    let categoryIds: string[] = [];
    let categoryNames: string[] = [];
    if (wanted.length) {
      const all = await this.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(
          and(
            eq(categories.companyId, scope.companyId),
            or(
              eq(categories.storeId, scope.storeId),
              isNull(categories.storeId),
            ),
          ),
        )
        .execute();
      const byName = new Map(all.map((c) => [c.name.trim().toLowerCase(), c]));
      const missing = wanted.filter((n) => !byName.has(n.toLowerCase()));
      if (missing.length) {
        return {
          error: `No category called ${missing.map((m) => `"${m}"`).join(', ')}. New categories are made under Collections. This store's categories: ${
            all
              .map((c) => c.name)
              .slice(0, 40)
              .join(', ') || 'none yet'
          }.`,
        };
      }
      const picked = wanted.map((n) => byName.get(n.toLowerCase())!);
      categoryIds = [...new Set(picked.map((c) => c.id))];
      categoryNames = picked.map((c) => c.name);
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
            "This person's role can't set stock. Prepare the product without stock, and say stock is added on the Inventory page.",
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

    const [sameName] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.companyId, scope.companyId),
          eq(products.storeId, scope.storeId),
          isNull(products.deletedAt),
          sql`lower(${products.name}) = ${name.toLowerCase()}`,
        ),
      )
      .limit(1)
      .execute();

    const currency = await this.products.getStoreCurrency(scope.storeId);
    const rows = [
      { label: 'Name', before: '—', after: name },
      { label: 'Price', before: '—', after: money(price, currency) },
      ...(sale !== undefined
        ? [{ label: 'Sale price', before: '—', after: money(sale, currency) }]
        : []),
      ...(cost !== undefined
        ? [{ label: 'Cost price', before: '—', after: money(cost, currency) }]
        : []),
      {
        label: 'Status',
        before: '—',
        after: status === 'active' ? 'Published' : 'Draft',
      },
      ...(categoryNames.length
        ? [
            {
              label: 'Categories',
              before: '—',
              after: categoryNames.join(', '),
            },
          ]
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
      ...(description
        ? [{ label: 'Description', before: '—', after: description }]
        : []),
    ];

    const warnings: string[] = [];
    if (sameName) warnings.push(`There's already a product called "${name}".`);
    if (status === 'active') {
      warnings.push(
        'It goes on sale in your store straight away, with no photos yet.',
      );
    } else {
      warnings.push(
        'It starts as a draft: add photos, then publish it from the product page.',
      );
    }

    return {
      title: `Create "${name}"`,
      params: {
        name,
        description,
        status,
        regularPrice: toPriceString(price),
        salePrice: sale !== undefined ? toPriceString(sale) : null,
        costPrice: cost !== undefined ? toPriceString(cost) : null,
        categoryIds,
        stock: location ? stockCount : 0,
        locationId: location?.id ?? null,
        locationName: location?.name ?? null,
      } satisfies CreateParams,
      preview: {
        summary: 'New product · one price, no options',
        rows,
        warnings,
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CreateParams;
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

    const created = await this.products.createProduct(
      scope.companyId,
      {
        storeId: scope.storeId,
        name: p.name,
        ...(p.description ? { description: p.description } : {}),
        status: p.status,
        productType: 'simple',
        regularPrice: p.regularPrice,
        ...(p.salePrice ? { salePrice: p.salePrice } : {}),
        ...(p.costPrice ? { costPrice: p.costPrice } : {}),
        ...(p.categoryIds.length ? { categoryIds: p.categoryIds } : {}),
      },
      actor.user,
      actor.ip,
    );

    if (p.stock > 0 && p.locationId) {
      try {
        const variantId = await this.defaultVariant(
          scope.companyId,
          created.id,
        );
        await this.stock.adjustInventoryLevel(
          scope.companyId,
          variantId,
          p.locationId,
          p.stock,
          actor.user,
          actor.ip,
          { note: 'Opening stock (via AI Assistant)' },
        );
      } catch (err) {
        // No product without the stock the card showed.
        await this.products
          .deleteProduct(scope.companyId, created.id, actor.user, actor.ip)
          .catch(() => undefined);
        throw err;
      }
    }

    return { productId: created.id };
  }

  async undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CreateParams;
    const productId = String(result.productId ?? '');
    if (!productId) throw new ActionRefused('There is no product to remove.');
    const variantId = await this.defaultVariant(scope.companyId, productId);

    // Its stock must be just what the card added.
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
        `"${p.name}" has sold or had stock moved since, so it stays. Archive it from the product page if you need to.`,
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
    await this.products.deleteProduct(
      scope.companyId,
      productId,
      actor.user,
      actor.ip,
    );
    return { restored: 1, skipped: 0 };
  }

  private async defaultVariant(companyId: string, productId: string) {
    const [row] = await this.db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, productId),
          isNull(productVariants.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!row)
      throw new ActionRefused("The new product's price row is missing.");
    return row.id;
  }
}
