import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { products } from 'src/infrastructure/drizzle/schema';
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

type Status = 'active' | 'draft' | 'archived';

// As the Products page's tabs name them.
const LABEL: Record<Status, string> = {
  active: 'Published',
  draft: 'Draft',
  archived: 'Archived',
};

type StatusParams = {
  status: Status;
  changes: { productId: string; before: Status }[];
};

/**
 * Publishes, drafts or archives products, several at once. Runs through
 * ProductsService.updateProductFields (the status alone).
 */
@Injectable()
export class ProductStatusAction implements ActionKind {
  readonly kind = 'product_status';
  readonly entity = 'product';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_product_status;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly products: ProductsService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const status = args.status;
    if (status !== 'active' && status !== 'draft' && status !== 'archived') {
      return {
        error:
          "status must be active (published), draft or archived. Ask which, if it isn't clear.",
      };
    }
    const notIds = (
      Array.isArray(args.productIds) ? args.productIds : []
    ).filter((v) => !isUuid(v));
    if (notIds.length) {
      return {
        error: `"${String(notIds[0]).slice(0, 60)}" isn't a product id. Look the products up with get_products; never make one up.`,
      };
    }
    const ids = uuidList(args.productIds);
    if (!ids.length) {
      return { error: 'Pass productIds: the products to change.' };
    }
    if (ids.length > MAX_ACTION_ROWS) {
      return {
        error: `One change can cover at most ${MAX_ACTION_ROWS} products.`,
      };
    }

    const rows = await this.find(scope.companyId, scope.storeId, ids);
    if (!rows.length) {
      return { error: 'None of those products are in this store.' };
    }
    const changes = rows.filter((r) => r.status !== status);
    if (!changes.length) {
      return {
        error: `Those products are already ${LABEL[status].toLowerCase()}.`,
      };
    }

    const warnings: string[] = [];
    if (status === 'archived') {
      warnings.push(
        'Archived products are hidden from your store; you can bring them back from the Archived tab.',
      );
    }
    if (status === 'active') {
      warnings.push('Published products show in your store.');
    }

    const verb =
      status === 'active'
        ? 'Publish'
        : status === 'draft'
          ? 'Move to draft'
          : 'Archive';
    return {
      title:
        changes.length === 1
          ? `${verb}: ${changes[0].name}`
          : `${verb} ${changes.length} products`,
      params: {
        status,
        changes: changes.map((r) => ({
          productId: r.id,
          before: r.status as Status,
        })),
      } satisfies StatusParams,
      preview: {
        summary: `${changes.length} ${changes.length === 1 ? 'product' : 'products'}`,
        rows: changes.map((r) => ({
          label: r.name,
          before: LABEL[r.status as Status] ?? r.status,
          after: LABEL[status],
          href: `/products/${r.id}`,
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
    const p = params as StatusParams;
    const current = await this.find(
      scope.companyId,
      scope.storeId,
      p.changes.map((c) => c.productId),
    );
    const now = new Map(current.map((r) => [r.id, r.status]));
    const moved = p.changes.filter((c) => now.get(c.productId) !== c.before);
    if (moved.length) {
      throw new ActionRefused(
        `${moved.length === 1 ? 'A product' : `${moved.length} products`} changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }
    const applied: StatusParams['changes'] = [];
    try {
      for (const c of p.changes) {
        await this.products.updateProductFields(
          scope.companyId,
          c.productId,
          { status: p.status },
          actor.user,
          actor.ip,
        );
        applied.push(c);
      }
    } catch (err) {
      for (const c of applied) {
        await this.products
          .updateProductFields(
            scope.companyId,
            c.productId,
            { status: c.before },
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
    const p = params as StatusParams;
    const current = await this.find(
      scope.companyId,
      scope.storeId,
      p.changes.map((c) => c.productId),
    );
    const now = new Map(current.map((r) => [r.id, r.status]));
    let restored = 0;
    let skipped = 0;
    for (const c of p.changes) {
      if (now.get(c.productId) !== p.status) {
        skipped++;
        continue;
      }
      await this.products.updateProductFields(
        scope.companyId,
        c.productId,
        { status: c.before },
        actor.user,
        actor.ip,
      );
      restored++;
    }
    return { restored, skipped };
  }

  private find(companyId: string, storeId: string, ids: string[]) {
    return this.db
      .select({ id: products.id, name: products.name, status: products.status })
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
}
