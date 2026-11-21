import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  categories,
  productCategories,
  products,
} from 'src/infrastructure/drizzle/schema';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  MAX_ACTION_ROWS,
  Prepared,
  isUuid,
  uuidList,
} from '../action.types';

type CategoryParams = {
  changes: { productId: string; before: string[]; after: string[] }[];
};

const names = (list: unknown) =>
  (Array.isArray(list) ? list : [])
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .slice(0, 20);

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * Adds products to categories (Collections) and takes them out, several
 * products at once, by the categories' names. Runs through
 * ProductsService.assignCategories, with each product's other categories
 * kept as they are. Makes no new categories: those are made under
 * Collections.
 */
@Injectable()
export class ProductCategoriesAction implements ActionKind {
  readonly kind = 'product_categories';
  readonly entity = 'product';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_product_categories;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly products: ProductsService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const notIds = (
      Array.isArray(args.productIds) ? args.productIds : []
    ).filter((v) => !isUuid(v));
    if (notIds.length) {
      return {
        error: `"${String(notIds[0]).slice(0, 60)}" isn't a product id. Look the products up with get_products; never make one up.`,
      };
    }
    const ids = uuidList(args.productIds);
    if (!ids.length)
      return { error: 'Pass productIds: the products to change.' };
    if (ids.length > MAX_ACTION_ROWS) {
      return {
        error: `One change can cover at most ${MAX_ACTION_ROWS} products.`,
      };
    }
    const add = names(args.add);
    const remove = names(args.remove);
    if (!add.length && !remove.length) {
      return { error: 'Pass add and/or remove: category names.' };
    }

    // The store's categories, by name, as Collections lists them.
    const all = await this.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(
        and(
          eq(categories.companyId, scope.companyId),
          or(eq(categories.storeId, scope.storeId), isNull(categories.storeId)),
        ),
      )
      .execute();
    const byName = new Map(all.map((c) => [c.name.trim().toLowerCase(), c]));
    const missing = [...add, ...remove].filter(
      (n) => !byName.has(n.toLowerCase()),
    );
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
    const addIds = add.map((n) => byName.get(n.toLowerCase())!.id);
    const removeIds = new Set(
      remove.map((n) => byName.get(n.toLowerCase())!.id),
    );
    const nameOf = new Map(all.map((c) => [c.id, c.name]));

    const rows = await this.find(scope.companyId, scope.storeId, ids);
    if (!rows.length)
      return { error: 'None of those products are in this store.' };
    const current = await this.current(rows.map((r) => r.id));

    const changes: (CategoryParams['changes'][number] & { name: string })[] =
      [];
    for (const r of rows) {
      const before = current.get(r.id) ?? [];
      const after = [
        ...new Set([...before.filter((id) => !removeIds.has(id)), ...addIds]),
      ];
      if (sameSet(before, after)) continue;
      changes.push({ productId: r.id, before, after, name: r.name });
    }
    if (!changes.length) {
      return { error: 'Those products are already in those categories.' };
    }

    const list = (idList: string[]) =>
      idList.map((id) => nameOf.get(id) ?? 'Unknown').join(', ') || 'None';
    const title = add.length
      ? remove.length
        ? `Move to ${add.join(', ')}`
        : `Add to ${add.join(', ')}`
      : `Take out of ${remove.join(', ')}`;

    return {
      title,
      params: {
        changes: changes.map(({ productId, before, after }) => ({
          productId,
          before,
          after,
        })),
      } satisfies CategoryParams,
      preview: {
        summary: `${changes.length} ${changes.length === 1 ? 'product' : 'products'}`,
        rows: changes.map((c) => ({
          label: c.name,
          before: list(c.before),
          after: list(c.after),
          href: `/products/${c.productId}`,
        })),
        warnings: [],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CategoryParams;
    const current = await this.current(p.changes.map((c) => c.productId));
    const moved = p.changes.filter(
      (c) => !sameSet(current.get(c.productId) ?? [], c.before),
    );
    if (moved.length) {
      throw new ActionRefused(
        `${moved.length === 1 ? "A product's categories" : `${moved.length} products' categories`} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }
    const applied: CategoryParams['changes'] = [];
    try {
      for (const c of p.changes) {
        await this.products.assignCategories(
          scope.companyId,
          c.productId,
          { categoryIds: c.after },
          actor.user,
          actor.ip,
        );
        applied.push(c);
      }
    } catch (err) {
      for (const c of applied) {
        await this.products
          .assignCategories(
            scope.companyId,
            c.productId,
            { categoryIds: c.before },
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
    const p = params as CategoryParams;
    const current = await this.current(p.changes.map((c) => c.productId));
    let restored = 0;
    let skipped = 0;
    for (const c of p.changes) {
      if (!sameSet(current.get(c.productId) ?? [], c.after)) {
        skipped++;
        continue;
      }
      await this.products.assignCategories(
        scope.companyId,
        c.productId,
        { categoryIds: c.before },
        actor.user,
        actor.ip,
      );
      restored++;
    }
    return { restored, skipped };
  }

  private find(companyId: string, storeId: string, ids: string[]) {
    return this.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          isNull(products.deletedAt),
          inArray(products.id, ids),
        ),
      )
      .execute();
  }

  private async current(productIds: string[]) {
    const rows = await this.db
      .select({
        productId: productCategories.productId,
        categoryId: productCategories.categoryId,
      })
      .from(productCategories)
      .where(inArray(productCategories.productId, productIds))
      .execute();
    const map = new Map<string, string[]>();
    for (const r of rows) {
      const list = map.get(r.productId) ?? [];
      list.push(r.categoryId);
      map.set(r.productId, list);
    }
    return map;
  }
}
