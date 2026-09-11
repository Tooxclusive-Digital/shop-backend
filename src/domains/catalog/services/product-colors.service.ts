import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNull, sql, inArray } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  productColors,
  productOptionValues,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateProductColorInput } from '../input/colors/create-color.type';
import { UpdateProductColorInput } from '../input/colors/update-color.type';

/** #RGB or #RRGGBB, normalised to the long form on the way in. */
const HEX_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

@Injectable()
export class ProductColorsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
  ) {}

  /**
   * Stored uppercase and always six digits, so two merchants writing
   * "#fff" and "#FFFFFF" get one comparable value.
   */
  private normalizeHex(raw: string): string {
    const hex = raw?.trim();
    if (!hex || !HEX_PATTERN.test(hex)) {
      throw new BadRequestException(
        `"${raw}" is not a valid hex colour. Use #RGB or #RRGGBB.`,
      );
    }

    const body = hex.slice(1);
    const full =
      body.length === 3
        ? body
            .split('')
            .map((c) => c + c)
            .join('')
        : body;

    return `#${full.toUpperCase()}`;
  }

  private normalizeName(raw: string): string {
    const name = raw?.trim().replace(/\s+/g, ' ');
    if (!name) throw new BadRequestException('Colour name is required.');
    return name;
  }

  /**
   * The palette, in the merchant's own order.
   *
   * Soft-deleted rows are excluded here but deliberately left joinable —
   * a product still pointing at a deleted colour keeps rendering.
   */
  async listColors(companyId: string) {
    return this.db
      .select()
      .from(productColors)
      .where(
        and(
          eq(productColors.companyId, companyId),
          isNull(productColors.deletedAt),
        ),
      )
      .orderBy(asc(productColors.position), asc(productColors.name))
      .execute();
  }

  async findByIdOrThrow(companyId: string, colorId: string) {
    const color = await this.db.query.productColors.findFirst({
      where: and(
        eq(productColors.companyId, companyId),
        eq(productColors.id, colorId),
        isNull(productColors.deletedAt),
      ),
    });

    if (!color) {
      throw new NotFoundException(`Colour not found for company ${companyId}`);
    }

    return color;
  }

  /**
   * Case-insensitive lookup, matching the partial unique index.
   *
   * This is what makes "red" resolve to an existing "Red" rather than
   * becoming a second row — the DB constraint is the backstop, but
   * finding the match first lets callers treat it as a hit instead of
   * an error.
   */
  async findByName(companyId: string, name: string) {
    const [existing] = await this.db
      .select()
      .from(productColors)
      .where(
        and(
          eq(productColors.companyId, companyId),
          isNull(productColors.deletedAt),
          sql`lower(${productColors.name}) = lower(${this.normalizeName(name)})`,
        ),
      )
      .limit(1)
      .execute();

    return existing ?? null;
  }

  /**
   * How many option values reference each colour.
   *
   * Drives the "used by 47 products" line before an edit or a delete —
   * the blast radius should be visible, since editing a colour changes
   * every storefront using it.
   */
  async getUsageCounts(
    companyId: string,
    colorIds?: string[],
  ): Promise<Record<string, number>> {
    if (colorIds && !colorIds.length) return {};

    const rows = await this.db
      .select({
        colorId: productOptionValues.productColorId,
        count: sql<number>`COUNT(DISTINCT ${productOptionValues.id})`,
      })
      .from(productOptionValues)
      .where(
        and(
          eq(productOptionValues.companyId, companyId),
          isNull(productOptionValues.deletedAt),
          sql`${productOptionValues.productColorId} IS NOT NULL`,
          ...(colorIds
            ? [inArray(productOptionValues.productColorId, colorIds)]
            : []),
        ),
      )
      .groupBy(productOptionValues.productColorId)
      .execute();

    return Object.fromEntries(
      rows
        .filter((r) => r.colorId)
        .map((r) => [r.colorId as string, Number(r.count)]),
    );
  }

  async listWithUsage(companyId: string) {
    const colors = await this.listColors(companyId);
    const usage = await this.getUsageCounts(
      companyId,
      colors.map((c) => c.id),
    );

    return colors.map((c) => ({ ...c, usageCount: usage[c.id] ?? 0 }));
  }

  /**
   * Creating a colour that already exists returns the existing row
   * rather than throwing.
   *
   * A merchant typing "red" when they have "Red" has not made a
   * mistake worth an error — they have asked for the colour they
   * already own. Callers can tell the two apart via `created`.
   */
  async createColor(
    companyId: string,
    dto: CreateProductColorInput,
    user?: User,
    ip?: string,
  ) {
    const name = this.normalizeName(dto.name);
    const hex = this.normalizeHex(dto.hex);

    const existing = await this.findByName(companyId, name);
    if (existing) return { color: existing, created: false };

    const [color] = await this.db
      .insert(productColors)
      .values({
        companyId,
        name,
        hex,
        position: dto.position ?? 1,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product_color',
        entityId: color.id,
        userId: user.id,
        ipAddress: ip,
        details: `Created colour ${color.name}`,
        changes: { companyId, name: color.name, hex: color.hex },
      });
    }

    return { color, created: true };
  }

  /**
   * Editing a colour updates every product using it — that is the point
   * of the palette, and why no hex is copied onto option values.
   */
  async updateColor(
    companyId: string,
    colorId: string,
    dto: UpdateProductColorInput,
    user?: User,
    ip?: string,
  ) {
    const before = await this.findByIdOrThrow(companyId, colorId);

    const patch: Partial<typeof productColors.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (dto.name !== undefined) {
      const name = this.normalizeName(dto.name);
      const clash = await this.findByName(companyId, name);
      if (clash && clash.id !== colorId) {
        throw new ConflictException(`You already have a colour named ${name}.`);
      }
      patch.name = name;
    }

    if (dto.hex !== undefined) patch.hex = this.normalizeHex(dto.hex);
    if (dto.position !== undefined) patch.position = dto.position;

    const [color] = await this.db
      .update(productColors)
      .set(patch)
      .where(
        and(
          eq(productColors.companyId, companyId),
          eq(productColors.id, colorId),
        ),
      )
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_color',
        entityId: colorId,
        userId: user.id,
        ipAddress: ip,
        details: `Updated colour ${color.name}`,
        changes: {
          before: { name: before.name, hex: before.hex },
          after: { name: color.name, hex: color.hex },
        },
      });
    }

    return color;
  }

  /**
   * Soft delete, consistent with the rest of the catalogue.
   *
   * Option values keep their productColorId, so the join simply finds
   * nothing and the storefront falls back to the name-matching guess —
   * a deleted colour degrades rather than breaking a live product page.
   */
  async deleteColor(
    companyId: string,
    colorId: string,
    user?: User,
    ip?: string,
  ) {
    const color = await this.findByIdOrThrow(companyId, colorId);
    const usage = await this.getUsageCounts(companyId, [colorId]);

    await this.db
      .update(productColors)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(productColors.companyId, companyId),
          eq(productColors.id, colorId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'product_color',
        entityId: colorId,
        userId: user.id,
        ipAddress: ip,
        details: `Deleted colour ${color.name}`,
        changes: {
          name: color.name,
          hex: color.hex,
          affectedOptionValues: usage[colorId] ?? 0,
        },
      });
    }

    return { id: colorId, affectedOptionValues: usage[colorId] ?? 0 };
  }

  /**
   * Bulk create, used for seeding a new palette and for reconciling
   * colour names arriving from a Shopify import.
   *
   * Names that already exist resolve to the existing row instead of
   * failing the batch, so the same payload can be sent twice safely.
   */
  async bulkCreate(
    companyId: string,
    entries: CreateProductColorInput[],
    user?: User,
    ip?: string,
  ) {
    const created: Array<{ id: string; name: string; hex: string }> = [];
    const existing: Array<{ id: string; name: string; hex: string }> = [];

    let position = 1;
    for (const entry of entries) {
      const result = await this.createColor(
        companyId,
        { ...entry, position: entry.position ?? position++ },
        user,
        ip,
      );

      const row = {
        id: result.color.id,
        name: result.color.name,
        hex: result.color.hex,
      };
      (result.created ? created : existing).push(row);
    }

    return { created, existing };
  }
}
