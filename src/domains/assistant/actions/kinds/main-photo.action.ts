import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { productImages, products } from 'src/infrastructure/drizzle/schema';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { isVideoMime } from 'src/domains/catalog/utils/product-media';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  Prepared,
  isUuid,
  numberArg,
} from '../action.types';

type PhotoParams = {
  productId: string;
  productName: string;
  before: string | null;
  after: string;
};

/**
 * Which of a product's photos is the main one (shown first in the store
 * and on the product's card). Photos already on the product only: new ones
 * are uploaded on the product page. Runs through
 * ProductsService.updateProductFields (defaultImageId alone), as the
 * product page's choice of main photo does.
 */
@Injectable()
export class MainPhotoAction implements ActionKind {
  readonly kind = 'main_photo';
  readonly entity = 'product';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_main_photo;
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
          ? `"${String(args.productId).slice(0, 60)}" isn't a product id. Look the product up with get_products; never make one up.`
          : 'Pass the productId.',
      };
    }
    const product = await this.product(
      scope.companyId,
      scope.storeId,
      String(args.productId).trim(),
    );
    if (!product) return { error: "That product isn't in this store." };

    const photos = await this.photos(scope.companyId, product.id);
    if (photos.length < 2) {
      return {
        error: photos.length
          ? `${product.name} has one photo, which is already the main one. New photos are uploaded on the product page.`
          : `${product.name} has no photos yet. Photos are uploaded on the product page.`,
      };
    }
    const position = numberArg(args.photo);
    if (
      position === undefined ||
      !Number.isInteger(position) ||
      position < 1 ||
      position > photos.length
    ) {
      return {
        error: `Pass photo: a number from 1 to ${photos.length}, counting ${product.name}'s photos in the order the product page shows them.`,
      };
    }
    const chosen = photos[position - 1];
    if (chosen.id === product.defaultImageId) {
      return {
        error: `Photo ${position} is already ${product.name}'s main photo.`,
      };
    }

    const describe = (id: string | null) => {
      const i = photos.findIndex((p) => p.id === id);
      if (i < 0) return 'Photo 1';
      const p = photos[i];
      const name = p.altText || p.fileName;
      return name ? `Photo ${i + 1} · ${name}` : `Photo ${i + 1}`;
    };

    return {
      title: `Change ${product.name}'s main photo`,
      params: {
        productId: product.id,
        productName: product.name,
        before: product.defaultImageId,
        after: chosen.id,
      } satisfies PhotoParams,
      preview: {
        summary: `${photos.length} photos on this product`,
        rows: [
          {
            label: 'Main photo',
            before: describe(product.defaultImageId),
            after: describe(chosen.id),
            href: `/products/${product.id}`,
          },
        ],
        warnings: [],
      },
    };
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as PhotoParams;
    await this.write(p, p.before, p.after, scope, actor);
    return { photo: p.after };
  }

  async undo(
    params: Record<string, unknown>,
    _result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as PhotoParams;
    if (!p.before) {
      throw new ActionRefused(
        'The product had no main photo set before, so there is nothing to put back.',
      );
    }
    await this.write(p, p.after, p.before, scope, actor);
    return { photo: p.before };
  }

  private async write(
    p: PhotoParams,
    from: string | null,
    to: string,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const product = await this.product(
      scope.companyId,
      scope.storeId,
      p.productId,
    );
    if (!product) throw new ActionRefused('That product no longer exists.');
    if (product.defaultImageId !== from) {
      throw new ActionRefused(
        `${p.productName}'s main photo changed since this card was made, so nothing was changed.`,
      );
    }
    const photos = await this.photos(scope.companyId, p.productId);
    if (!photos.some((ph) => ph.id === to)) {
      throw new ActionRefused('That photo is no longer on the product.');
    }
    await this.products.updateProductFields(
      scope.companyId,
      p.productId,
      { defaultImageId: to },
      actor.user,
      actor.ip,
    );
  }

  private async product(companyId: string, storeId: string, productId: string) {
    const [row] = await this.db
      .select({
        id: products.id,
        name: products.name,
        defaultImageId: products.defaultImageId,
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

  // Photos in the order the product page shows them; videos can't be the
  // main photo (pickDefaultPhoto skips them too).
  private async photos(companyId: string, productId: string) {
    const rows = await this.db
      .select({
        id: productImages.id,
        fileName: productImages.fileName,
        altText: productImages.altText,
        mimeType: productImages.mimeType,
      })
      .from(productImages)
      .where(
        and(
          eq(productImages.companyId, companyId),
          eq(productImages.productId, productId),
          isNull(productImages.deletedAt),
        ),
      )
      .orderBy(productImages.position)
      .execute();
    return rows.filter((r) => !isVideoMime(r.mimeType));
  }
}
