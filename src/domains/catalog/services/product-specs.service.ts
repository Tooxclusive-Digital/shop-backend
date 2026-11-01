import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { productSpecs, products } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { User } from 'src/domains/iam/types/user.type';
import { ProductSpecInput } from '../input/specs/spec.type';

/** Max rows per product — a guard against a runaway paste, not a design limit. */
const MAX_SPECS = 200;

/**
 * What a dimensions diagram can be, with the extension its stored file
 * gets. The admin converts uploads to WebP; PNG and JPEG are accepted
 * too so a file uploaded some other way is not refused.
 */
export const DIMENSIONS_IMAGE_TYPES = {
  'image/webp': '.webp',
  'image/png': '.png',
  'image/jpeg': '.jpg',
} as const;

export type DimensionsImageType = keyof typeof DIMENSIONS_IMAGE_TYPES;

/**
 * Groups the storefront has a renderer for.
 *
 * Not enforced: an unrecognised group is legitimate — the admin offers
 * an "Other" escape hatch so a catalogue nobody anticipated is not
 * forced into a wrong group — and it falls through to the generic
 * label/value table. Listed here so the set is discoverable from the
 * backend rather than only in the admin's config.
 */
export const KNOWN_SPEC_GROUPS = [
  'dimensions',
  'layers',
  'materials',
  'performance',
  'care',
] as const;

@Injectable()
export class ProductSpecsService {
  private readonly logger = new Logger(ProductSpecsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly aws: AwsService,
  ) {}

  /**
   * "Fill Power" -> "fill_power".
   *
   * Derived rather than typed by the merchant: one field to fill in
   * instead of two, and the label is the thing they actually care
   * about. The cost is that two products can disagree on a key for the
   * same concept, which only matters once a comparison page exists —
   * a company-level spec catalogue is the fix when it does.
   */
  private deriveKey(label: string): string {
    const key = label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    if (!key) {
      throw new BadRequestException(
        `"${label}" has no letters or digits to make a key from.`,
      );
    }

    return key.slice(0, 100);
  }

  private normalizeGroup(raw?: string | null): string | null {
    const group = raw?.trim().toLowerCase().replace(/\s+/g, '_');
    return group ? group.slice(0, 100) : null;
  }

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
   * Every spec for a product, in the order the storefront renders them:
   * grouped, then by position within the group.
   */
  async listForProduct(companyId: string, productId: string) {
    return this.db
      .select()
      .from(productSpecs)
      .where(
        and(
          eq(productSpecs.companyId, companyId),
          eq(productSpecs.productId, productId),
          isNull(productSpecs.deletedAt),
        ),
      )
      .orderBy(
        asc(productSpecs.group),
        asc(productSpecs.position),
        asc(productSpecs.label),
      )
      .execute();
  }

  /**
   * Replaces a product's entire spec set in one transaction.
   *
   * Replace rather than per-row CRUD because that is what the admin
   * form does — the merchant edits a table and saves it, so diffing
   * individual rows would be inventing an interaction nobody asked for.
   * Hard delete of the old rows, not soft: these are rows the merchant
   * just removed from a form they are looking at, not history worth
   * keeping, and soft-deleting would collide with the partial unique
   * index on re-adding the same key.
   */
  async replaceForProduct(
    companyId: string,
    productId: string,
    specs: ProductSpecInput[],
    user?: User,
    ip?: string,
  ) {
    await this.assertProductBelongsToCompany(companyId, productId);

    if (specs.length > MAX_SPECS) {
      throw new BadRequestException(
        `A product can have at most ${MAX_SPECS} specs; got ${specs.length}.`,
      );
    }

    const seen = new Set<string>();
    const rows = specs.map((spec, index) => {
      const label = spec.label?.trim();
      if (!label) {
        throw new BadRequestException(`Spec ${index + 1} has no label.`);
      }

      const value = spec.value?.trim();
      if (!value) {
        throw new BadRequestException(`"${label}" has no value.`);
      }

      const key = (spec.key?.trim() || this.deriveKey(label)).slice(0, 100);

      // Two rows with the same key would trip the unique index mid-insert
      // and roll back the whole save with a Postgres error rather than
      // something the merchant can act on.
      if (seen.has(key)) {
        throw new BadRequestException(
          `Two specs resolve to the same key "${key}" — rename one of them.`,
        );
      }
      seen.add(key);

      return {
        companyId,
        productId,
        group: this.normalizeGroup(spec.group),
        key,
        label,
        value,
        unit: spec.unit?.trim() || null,
        position: spec.position ?? index + 1,
      };
    });

    const inserted = await this.db.transaction(async (tx) => {
      await tx
        .delete(productSpecs)
        .where(
          and(
            eq(productSpecs.companyId, companyId),
            eq(productSpecs.productId, productId),
          ),
        )
        .execute();

      if (!rows.length) return [];

      return tx.insert(productSpecs).values(rows).returning().execute();
    });

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_specs',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: `Updated specifications (${inserted.length} row(s))`,
        changes: {
          productId,
          count: inserted.length,
          groups: [...new Set(rows.map((r) => r.group).filter(Boolean))],
        },
      });
    }

    return inserted;
  }

  /** The product's dimensions diagram, or null when it has none. */
  async getDimensionsImage(companyId: string, productId: string) {
    const product = await this.assertProductBelongsToCompany(
      companyId,
      productId,
    );
    return product.dimensionsImageUrl
      ? { url: product.dimensionsImageUrl }
      : null;
  }

  /**
   * Sets the dimensions diagram from a fresh upload, replacing any it had.
   *
   * Takes the upload's storage key, never a URL, the same way product
   * photos are attached: the key must be one of this company's own
   * just-uploaded product files (straight under products/, or tmp/ from
   * before uploads stopped going there), which is then moved under the
   * product so replacing the diagram can only ever delete a diagram.
   * The replaced diagram's file is deleted once the new one is saved.
   */
  async setDimensionsImage(
    companyId: string,
    productId: string,
    input: { key: string; mimeType: DimensionsImageType },
    user?: User,
    ip?: string,
  ) {
    const product = await this.assertProductBelongsToCompany(
      companyId,
      productId,
    );

    const extension = DIMENSIONS_IMAGE_TYPES[input.mimeType];
    if (!extension) {
      throw new BadRequestException(
        'The diagram must be a WebP, PNG or JPEG image.',
      );
    }

    const key = input.key?.trim() ?? '';
    const uploads = `companies/${companyId}/products/`;
    const name = key.startsWith(uploads)
      ? key.slice(uploads.length).replace(/^tmp\//, '')
      : '';
    if (!name || name.includes('/') || key.includes('..')) {
      throw new BadRequestException('Invalid image key');
    }

    try {
      await this.aws.assertObjectExists(key);
    } catch {
      throw new BadRequestException(
        'The uploaded diagram could not be found. Try uploading it again.',
      );
    }

    const moved = await this.aws.moveObject({
      fromKey: key,
      toKey: `companies/${companyId}/products/${productId}/dimensions/${defaultId()}${extension}`,
    });

    await this.db
      .update(products)
      .set({
        dimensionsImageUrl: moved.url,
        dimensionsImageStorageKey: moved.key,
        updatedAt: new Date(),
      })
      .where(and(eq(products.companyId, companyId), eq(products.id, productId)))
      .execute();

    await this.deleteStoredFile(product.dimensionsImageStorageKey);
    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_specs',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: product.dimensionsImageUrl
          ? 'Replaced the dimensions diagram'
          : 'Added a dimensions diagram',
        changes: { productId, dimensionsImage: moved.url },
      });
    }

    return { url: moved.url };
  }

  /** Removes the dimensions diagram and deletes its file. */
  async removeDimensionsImage(
    companyId: string,
    productId: string,
    user?: User,
    ip?: string,
  ) {
    const product = await this.assertProductBelongsToCompany(
      companyId,
      productId,
    );
    if (!product.dimensionsImageUrl && !product.dimensionsImageStorageKey) {
      return null;
    }

    await this.db
      .update(products)
      .set({
        dimensionsImageUrl: null,
        dimensionsImageStorageKey: null,
        updatedAt: new Date(),
      })
      .where(and(eq(products.companyId, companyId), eq(products.id, productId)))
      .execute();

    await this.deleteStoredFile(product.dimensionsImageStorageKey);
    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_specs',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Removed the dimensions diagram',
        changes: { productId, dimensionsImage: null },
      });
    }

    return null;
  }

  /**
   * Best effort: a file left behind costs a few KB of storage, whereas
   * failing the request over it would undo a change the merchant made.
   */
  private async deleteStoredFile(key: string | null) {
    if (!key) return;
    try {
      await this.aws.deleteKeys([key]);
    } catch (err) {
      this.logger.warn(
        `Could not delete the old dimensions diagram ${key}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
