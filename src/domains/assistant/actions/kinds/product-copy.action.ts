import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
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
  Prepared,
  isUuid,
} from '../action.types';

// The fields the product page's "Generate" fills, and where each is kept:
// a product column, or a key in the product's metadata (edit-product.tsx).
const FIELDS = {
  name: { label: 'Name', column: 'name' },
  description: { label: 'Description', column: 'description' },
  details: { label: 'Details', meta: 'details' },
  howItFeelsAndLooks: {
    label: 'How it feels and looks',
    meta: 'how_it_feels_and_looks',
  },
  whyYouWillLoveIt: {
    label: "Why you'll love it",
    meta: 'why_you_will_love_it',
  },
  seoTitle: { label: 'SEO title', column: 'seoTitle' },
  seoDescription: { label: 'SEO description', column: 'seoDescription' },
} as const;

type Field = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as Field[];
const MAX_LENGTH = 5000;

type CopyParams = {
  productId: string;
  productName: string;
  /** Each field's text before and after. */
  before: Partial<Record<Field, string>>;
  after: Partial<Record<Field, string>>;
};

type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  metadata: unknown;
};

function valueOf(product: ProductRow, field: Field): string {
  const spec = FIELDS[field];
  if ('column' in spec) return product[spec.column] ?? '';
  const meta = (product.metadata ?? {}) as Record<string, unknown>;
  const v = meta[spec.meta];
  return typeof v === 'string' ? v : '';
}

/**
 * Saves copy onto a product: the description and the sections the product
 * page's "Generate" fills, and the SEO title and description. Today the
 * Assistant's copy tools only suggest text; this is how it gets saved, once
 * the merchant confirms. Runs through ProductsService.updateProductFields,
 * which writes the words alone.
 */
@Injectable()
export class ProductCopyAction implements ActionKind {
  readonly kind = 'product_copy';
  readonly entity = 'product';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_product_copy;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly products: ProductsService,
  ) {}

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    if (!isUuid(args.productId)) {
      return {
        error: args.productId
          ? `"${String(args.productId).slice(0, 60)}" isn't a product id. Look the product up with get_products and pass its id; never make one up.`
          : 'Pass the productId (from get_products or the product the merchant is on).',
      };
    }
    const product = await this.find(
      scope.companyId,
      scope.storeId,
      String(args.productId).trim(),
    );
    if (!product) {
      return { error: "That product isn't in this store." };
    }

    const before: CopyParams['before'] = {};
    const after: CopyParams['after'] = {};
    for (const field of FIELD_NAMES) {
      if (typeof args[field] !== 'string') continue;
      const text = (args[field] as string).trim();
      if (!text) continue;
      if (text.length > MAX_LENGTH) {
        return {
          error: `${FIELDS[field].label} is too long (${text.length} characters; ${MAX_LENGTH} at most).`,
        };
      }
      const current = valueOf(product, field);
      if (current === text) continue;
      before[field] = current;
      after[field] = text;
    }

    const changed = Object.keys(after) as Field[];
    if (!changed.length) {
      return {
        error:
          'Pass the text to save: description, details, howItFeelsAndLooks, whyYouWillLoveIt, seoTitle or seoDescription (different from what is there now).',
      };
    }

    const warnings: string[] = [];
    if ((after.seoTitle?.length ?? 0) > 60) {
      warnings.push(
        'The SEO title is over 60 characters; search results may cut it short.',
      );
    }
    if ((after.seoDescription?.length ?? 0) > 160) {
      warnings.push(
        'The SEO description is over 160 characters; search results may cut it short.',
      );
    }
    const replacing = changed.filter((f) => before[f]);
    if (replacing.length) {
      warnings.push(
        `This replaces the current ${replacing.map((f) => FIELDS[f].label.toLowerCase()).join(', ')}.`,
      );
    }

    if (after.name !== undefined && after.name.length > 200) {
      return { error: 'A product name can be 200 characters at most.' };
    }
    const onlyName = changed.length === 1 && changed[0] === 'name';

    return {
      title: onlyName
        ? `Rename ${product.name}`
        : `Save new copy for ${product.name}`,
      params: {
        productId: product.id,
        productName: product.name,
        before,
        after,
      } satisfies CopyParams,
      preview: {
        summary: changed.map((f) => FIELDS[f].label).join(', '),
        rows: changed.map((f) => ({
          label: FIELDS[f].label,
          before: before[f] || '—',
          after: after[f]!,
          href: `/products/${product.id}`,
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
    const p = params as CopyParams;
    await this.write(p, p.before, p.after, scope, actor);
    return { fields: Object.keys(p.after) };
  }

  async undo(
    params: Record<string, unknown>,
    _result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as CopyParams;
    await this.write(p, p.after, p.before, scope, actor);
    return { fields: Object.keys(p.before) };
  }

  // Writes `to` over the fields, if each still reads `from`: text someone
  // has edited since is theirs, so the whole change is refused.
  private async write(
    p: CopyParams,
    from: CopyParams['before'],
    to: CopyParams['after'],
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const product = await this.find(
      scope.companyId,
      scope.storeId,
      p.productId,
    );
    if (!product) throw new ActionRefused('That product no longer exists.');

    const fields = Object.keys(p.after) as Field[];
    const edited = fields.filter(
      (f) => valueOf(product, f) !== (from[f] ?? ''),
    );
    if (edited.length) {
      throw new ActionRefused(
        `${p.productName}'s ${edited.map((f) => FIELDS[f].label.toLowerCase()).join(', ')} changed since this card was made, so nothing was changed.`,
      );
    }

    const dto: {
      name?: string;
      description?: string | null;
      seoTitle?: string | null;
      seoDescription?: string | null;
      metadata?: Record<string, unknown>;
    } = {};
    const metadata = {
      ...((product.metadata ?? {}) as Record<string, unknown>),
    };
    let metaTouched = false;
    for (const f of fields) {
      const spec = FIELDS[f];
      const text = to[f] ?? '';
      if ('column' in spec && spec.column === 'name') {
        // A product always has a name.
        if (text) dto.name = text;
      } else if ('column' in spec) {
        // Empty goes back as null, as a field never filled in reads.
        dto[spec.column] = text || null;
      } else {
        metaTouched = true;
        if (text) metadata[spec.meta] = text;
        else delete metadata[spec.meta];
      }
    }
    if (metaTouched) dto.metadata = metadata;

    // Only the words: updateProduct's variant handling can add a ₦0
    // variant to some simple products (see updateProductFields).
    await this.products.updateProductFields(
      scope.companyId,
      p.productId,
      dto,
      actor.user,
      actor.ip,
    );
  }

  private async find(
    companyId: string,
    storeId: string,
    productId: string,
  ): Promise<ProductRow | undefined> {
    const [row] = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        seoTitle: products.seoTitle,
        seoDescription: products.seoDescription,
        metadata: products.metadata,
      })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          eq(products.id, productId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    return row;
  }
}
