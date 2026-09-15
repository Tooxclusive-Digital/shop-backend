import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { productSpecs, products } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { ProductSpecInput } from '../input/specs/spec.type';

/** Max rows per product — a guard against a runaway paste, not a design limit. */
const MAX_SPECS = 200;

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
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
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
}
