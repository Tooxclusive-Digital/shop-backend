import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  productImages,
  productOptionValueImages,
  productOptionValues,
  productOptions,
  products,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  MAX_VARIABLE_PRODUCT_PHOTOS,
  photosOnly,
} from '../utils/product-media';
import { OptionValueImagesInput } from '../input/images/option-value-images.type';

/**
 * A guard against a runaway selection, not a design limit: a value can't
 * need more photos than its product may have.
 */
const MAX_IMAGES_PER_VALUE = MAX_VARIABLE_PRODUCT_PHOTOS;

/**
 * Which of a product's photos belong to which option value — the five
 * Navy shots, the five Clay shots.
 *
 * Every read and write is scoped by company AND verified to belong to
 * the product being edited: the ids arrive from a client, and an
 * optionValueId from another company's product would otherwise tag
 * images across a tenant boundary.
 */
@Injectable()
export class OptionValueImagesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
  ) {}

  private async assertProductBelongsToCompany(
    companyId: string,
    productId: string,
  ) {
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
    });

    if (!product) {
      throw new NotFoundException(`Product not found for company ${companyId}`);
    }

    return product;
  }

  /**
   * Every tagged image for a product, grouped by option value and in
   * gallery order.
   *
   * Returns a map rather than a flat list because that is the shape the
   * storefront needs — select a value, take its array — and building it
   * here keeps the mapper from re-grouping on every product read.
   */
  async listForProduct(
    companyId: string,
    productId: string,
  ): Promise<
    Record<string, { id: string; src: string; alt: string | null }[]>
  > {
    const rows = await this.db
      .select({
        optionValueId: productOptionValueImages.optionValueId,
        imageId: productImages.id,
        url: productImages.url,
        altText: productImages.altText,
      })
      .from(productOptionValueImages)
      .innerJoin(
        productImages,
        eq(productImages.id, productOptionValueImages.imageId),
      )
      .where(
        and(
          eq(productOptionValueImages.companyId, companyId),
          eq(productOptionValueImages.productId, productId),
          isNull(productOptionValueImages.deletedAt),
        ),
      )
      .orderBy(
        asc(productOptionValueImages.optionValueId),
        asc(productOptionValueImages.position),
      )
      .execute();

    const out: Record<
      string,
      { id: string; src: string; alt: string | null }[]
    > = {};

    for (const row of rows) {
      (out[row.optionValueId] ??= []).push({
        id: row.imageId,
        src: row.url,
        alt: row.altText,
      });
    }

    return out;
  }

  /**
   * Replaces the images tagged to one option value.
   *
   * Replace rather than per-row CRUD, for the same reason the specs
   * service does it: the admin edits a list and saves it, so diffing
   * individual rows would invent an interaction nobody asked for. An
   * empty array is a legitimate call — it means "untag everything for
   * this colour", and the value falls back to the untagged gallery.
   *
   * Hard delete, not soft: these are rows the merchant just removed from
   * a list they are looking at, not history worth keeping, and a soft
   * delete would collide with the partial unique index when they re-add
   * the same image.
   */
  async replaceForOptionValue(
    companyId: string,
    productId: string,
    input: OptionValueImagesInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertProductBelongsToCompany(companyId, productId);

    const imageIds = [...new Set(input.imageIds)];

    if (imageIds.length > MAX_IMAGES_PER_VALUE) {
      throw new BadRequestException(
        `A colour can have at most ${MAX_IMAGES_PER_VALUE} images`,
      );
    }

    // The option value must belong to THIS product — an id from another
    // product, or another company's, would otherwise be tagged happily.
    const [optionValue] = await this.db
      .select({ id: productOptionValues.id, value: productOptionValues.value })
      .from(productOptionValues)
      .innerJoin(
        productOptions,
        eq(productOptions.id, productOptionValues.productOptionId),
      )
      .where(
        and(
          eq(productOptionValues.id, input.optionValueId),
          eq(productOptionValues.companyId, companyId),
          eq(productOptions.productId, productId),
          isNull(productOptionValues.deletedAt),
        ),
      )
      .limit(1)
      .execute();

    if (!optionValue) {
      throw new NotFoundException('Option value not found on this product');
    }

    // Likewise every image: tagging a photo from a different product
    // would render a gallery the merchant never uploaded there.
    if (imageIds.length) {
      const owned = await this.db
        .select({ id: productImages.id })
        .from(productImages)
        .where(
          and(
            eq(productImages.companyId, companyId),
            eq(productImages.productId, productId),
            inArray(productImages.id, imageIds),
            // A colour's gallery is photos; the video plays after them.
            photosOnly(productImages.mimeType),
          ),
        )
        .execute();

      if (owned.length !== imageIds.length) {
        throw new BadRequestException(
          'One or more images do not belong to this product',
        );
      }
    }

    const rows = imageIds.map((imageId, idx) => ({
      companyId,
      productId,
      optionValueId: input.optionValueId,
      imageId,
      // 1-based, matching the collections reorder convention.
      position: idx + 1,
    }));

    const inserted = await this.db.transaction(async (tx) => {
      await tx
        .delete(productOptionValueImages)
        .where(
          and(
            eq(productOptionValueImages.companyId, companyId),
            eq(productOptionValueImages.optionValueId, input.optionValueId),
          ),
        )
        .execute();

      if (!rows.length) return [];

      return tx
        .insert(productOptionValueImages)
        .values(rows)
        .returning()
        .execute();
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_option_value_images',
        entityId: input.optionValueId,
        userId: user.id,
        ipAddress: ip,
        details: `Set ${inserted.length} image(s) for "${optionValue.value}"`,
        changes: {
          productId,
          optionValueId: input.optionValueId,
          count: inserted.length,
        },
      });
    }

    return inserted;
  }
}
