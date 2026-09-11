import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { taxes } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { CreateTaxInput, UpdateTaxInput } from './inputs';

/**
 * Turns a unique-violation into something a merchant can act on.
 *
 * The channel indexes are partial and Postgres reports them by name, so
 * without this a second website tax surfaced as "Tax name already
 * exists" — pointing at the wrong field entirely.
 */
function constraintMessage(e: unknown): string {
  const detail = String(
    (e as { constraint?: string; message?: string })?.constraint ??
      (e as { message?: string })?.message ??
      '',
  );

  if (detail.includes('taxes_store_website_uq')) {
    return 'Another active tax already applies to website checkout for this store. Turn it off there first, or deactivate it.';
  }
  if (detail.includes('taxes_store_pos_uq')) {
    return 'Another active tax already applies to POS checkout for this store. Turn it off there first, or deactivate it.';
  }
  return 'Tax name already exists';
}

@Injectable()
export class TaxService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  private tags(companyId: string) {
    return [
      `company:${companyId}:billing`,
      `company:${companyId}:billing:taxes`,
    ];
  }

  private cacheKeyList(active?: boolean, storeId?: string | null) {
    return [
      'billing',
      'taxes',
      'list',
      storeId ?? 'company-default',
      active === undefined ? 'all' : active ? 'active' : 'inactive',
    ];
  }

  async create(user: User, dto: CreateTaxInput, ip?: string) {
    const companyId = user.companyId;

    if (dto.rateBps < 0) throw new BadRequestException('rateBps must be >= 0');
    if (!dto.name?.trim()) throw new BadRequestException('name is required');

    const created = await this.db.transaction(async (tx) => {
      // if isDefault: unset other defaults first
      if (dto.isDefault) {
        await tx
          .update(taxes)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(taxes.companyId, companyId))
          .execute();
      }

      let created;
      try {
        const [row] = await tx
          .insert(taxes)
          .values({
            companyId,
            name: dto.name.trim(),
            code: dto.code ?? null,
            rateBps: dto.rateBps,
            isInclusive: dto.isInclusive ?? false,
            isDefault: dto.isDefault ?? false,
            isActive: dto.isActive ?? true,
            // Passed through only when supplied, so the column defaults
            // apply: app/POS on, website off until a merchant says so.
            ...(dto.applyToWebsite === undefined
              ? {}
              : { applyToWebsite: dto.applyToWebsite }),
            ...(dto.applyToPos === undefined
              ? {}
              : { applyToPos: dto.applyToPos }),
            storeId: dto.storeId ?? null,
          })
          .returning()
          .execute();
        created = row;
      } catch (e: any) {
        throw new BadRequestException(constraintMessage(e), { cause: e });
      }

      await this.auditService.logAction({
        action: 'create',
        entity: 'tax',
        entityId: created.id,
        userId: user.id,
        details: 'Created tax',
        ipAddress: ip,
        changes: {
          companyId,
          taxId: created.id,
          name: created.name,
          code: created.code,
          rateBps: created.rateBps,
          isInclusive: created.isInclusive,
          isDefault: created.isDefault,
          isActive: created.isActive,
          applyToWebsite: created.applyToWebsite,
          applyToPos: created.applyToPos,
        },
      });

      // bump version once per write
      await this.cache.bumpCompanyVersion(companyId);
      return created;
    });

    await this.companySettings.markOnboardingStep(
      companyId,
      'tax_review_complete',
      true,
    );

    return created;
  }

  async list(
    companyId: string,
    opts?: { active?: boolean; storeId?: string | null },
  ) {
    const active = opts?.active;
    const storeId = opts?.storeId ?? null;

    return this.cache.getOrSetVersioned(
      companyId,
      this.cacheKeyList(active, storeId), // ✅ MUST include storeId
      async () => {
        // -------------------------
        // Company default (no storeId)
        // -------------------------
        if (!storeId) {
          const whereClause =
            active === undefined
              ? and(eq(taxes.companyId, companyId), isNull(taxes.storeId))
              : and(
                  eq(taxes.companyId, companyId),
                  isNull(taxes.storeId),
                  eq(taxes.isActive, active),
                );

          return this.db.select().from(taxes).where(whereClause).execute();
        }

        // -------------------------
        // Store taxes first
        // -------------------------
        const storeWhere =
          active === undefined
            ? and(eq(taxes.companyId, companyId), eq(taxes.storeId, storeId))
            : and(
                eq(taxes.companyId, companyId),
                eq(taxes.storeId, storeId),
                eq(taxes.isActive, active),
              );

        const storeRows = await this.db
          .select()
          .from(taxes)
          .where(storeWhere)
          .execute();

        if (storeRows.length > 0) return storeRows;

        // -------------------------
        // Fallback to company default
        // -------------------------
        const fallbackWhere =
          active === undefined
            ? and(eq(taxes.companyId, companyId), isNull(taxes.storeId))
            : and(
                eq(taxes.companyId, companyId),
                isNull(taxes.storeId),
                eq(taxes.isActive, active),
              );

        return this.db.select().from(taxes).where(fallbackWhere).execute();
      },
      { tags: this.tags(companyId) },
    );
  }

  async getById(companyId: string, taxId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['taxes', 'byId', taxId],
      async () => {
        const [row] = await this.db
          .select()
          .from(taxes)
          .where(and(eq(taxes.companyId, companyId), eq(taxes.id, taxId)))
          .limit(1)
          .execute();

        if (!row) throw new NotFoundException('Tax not found');
        return row;
      },
      { tags: this.tags(companyId) },
    );
  }

  async update(user: User, taxId: string, dto: UpdateTaxInput, ip?: string) {
    const companyId = user.companyId;

    // ensure exists (also helps with cache warming)
    const before = await this.getById(companyId, taxId);

    return this.db.transaction(async (tx) => {
      // If setting as default, unset others
      if (dto.isDefault === true) {
        await tx
          .update(taxes)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(taxes.companyId, companyId))
          .execute();
      }

      // if isDefault explicitly false, that's ok (no extra work)
      // if isActive false, also force isDefault false to keep invariant clean
      const forceUnsetDefault = dto.isActive === false;

      // Same handling as create: the channel indexes are enforced here
      // too, so turning a switch on for a second tax must explain itself
      // rather than surfacing a raw constraint error.
      let updated;
      try {
        [updated] = await tx
          .update(taxes)
          .set({
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.code !== undefined ? { code: dto.code } : {}),
            ...(dto.rateBps !== undefined ? { rateBps: dto.rateBps } : {}),
            ...(dto.isInclusive !== undefined
              ? { isInclusive: dto.isInclusive }
              : {}),
            ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            ...(dto.isDefault !== undefined
              ? { isDefault: dto.isDefault }
              : {}),
            ...(dto.applyToWebsite !== undefined
              ? { applyToWebsite: dto.applyToWebsite }
              : {}),
            ...(dto.applyToPos !== undefined
              ? { applyToPos: dto.applyToPos }
              : {}),
            ...(forceUnsetDefault ? { isDefault: false } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(taxes.companyId, companyId), eq(taxes.id, taxId)))
          .returning()
          .execute();
      } catch (e: any) {
        throw new BadRequestException(constraintMessage(e), { cause: e });
      }

      if (!updated) throw new NotFoundException('Tax not found');

      await this.auditService.logAction({
        action: 'update',
        entity: 'tax',
        entityId: updated.id,
        userId: user.id,
        details: 'Updated tax',
        ipAddress: ip,
        changes: {
          companyId,
          taxId: updated.id,
          before,
          after: updated,
        },
      });

      await this.cache.bumpCompanyVersion(companyId);
      return updated;
    });
  }

  /**
   * Recommended: deactivate instead of delete (safe for invoices history).
   */
  async deactivate(user: User, taxId: string, ip?: string) {
    const companyId = user.companyId;

    const before = await this.getById(companyId, taxId);

    const [updated] = await this.db
      .update(taxes)
      .set({
        isActive: false,
        isDefault: false,
        updatedAt: new Date(),
      })
      .where(and(eq(taxes.companyId, companyId), eq(taxes.id, taxId)))
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Tax not found');

    await this.auditService.logAction({
      action: 'delete', // or "deactivate" if your audit supports it
      entity: 'tax',
      entityId: updated.id,
      userId: user.id,
      details: 'Deactivated tax',
      ipAddress: ip,
      changes: {
        companyId,
        taxId: updated.id,
        before,
        after: updated,
      },
    });

    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }

  async setDefault(user: User, taxId: string, ip?: string) {
    const companyId = user.companyId;

    // ensure exists
    await this.getById(companyId, taxId);

    return this.db.transaction(async (tx) => {
      await tx
        .update(taxes)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(eq(taxes.companyId, companyId))
        .execute();

      const [updated] = await tx
        .update(taxes)
        .set({ isDefault: true, isActive: true, updatedAt: new Date() })
        .where(and(eq(taxes.companyId, companyId), eq(taxes.id, taxId)))
        .returning()
        .execute();

      if (!updated) throw new NotFoundException('Tax not found');

      await this.auditService.logAction({
        action: 'update',
        entity: 'tax',
        entityId: updated.id,
        userId: user.id,
        details: 'Set default tax',
        ipAddress: ip,
        changes: {
          companyId,
          taxId: updated.id,
          isDefault: true,
        },
      });

      await this.cache.bumpCompanyVersion(companyId);
      return updated;
    });
  }
}
