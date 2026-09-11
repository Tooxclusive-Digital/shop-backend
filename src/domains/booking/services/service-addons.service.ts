import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { serviceAddons, stores } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateServiceAddonInput } from '../input/create-service-addon.type';
import { UpdateServiceAddonInput } from '../input/update-service-addon.type';

@Injectable()
export class ServiceAddonsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  async getStoreCurrency(storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
      columns: { defaultCurrency: true },
    });
    return store?.defaultCurrency ?? 'USD';
  }

  async findByIdOrThrow(companyId: string, addonId: string) {
    const row = await this.db.query.serviceAddons.findFirst({
      where: and(
        eq(serviceAddons.companyId, companyId),
        eq(serviceAddons.id, addonId),
        isNull(serviceAddons.deletedAt),
      ),
    });

    if (!row) throw new NotFoundException('Service add-on not found');
    return row;
  }

  async list(
    companyId: string,
    storeId: string,
    opts?: { activeOnly?: boolean },
  ) {
    return this.cache.getOrSetVersioned(
      companyId,
      [
        'booking',
        'service-addons',
        storeId,
        opts?.activeOnly ? 'active' : 'all',
      ],
      async () => {
        const clauses = [
          eq(serviceAddons.companyId, companyId),
          eq(serviceAddons.storeId, storeId),
          isNull(serviceAddons.deletedAt),
        ];

        if (opts?.activeOnly) clauses.push(eq(serviceAddons.isActive, true));

        const [rows, currency] = await Promise.all([
          this.db
            .select({
              id: serviceAddons.id,
              name: serviceAddons.name,
              description: serviceAddons.description,
              priceMinor: serviceAddons.priceMinor,
              sortOrder: serviceAddons.sortOrder,
              isActive: serviceAddons.isActive,
              requiresText: serviceAddons.requiresText,
              responseType: serviceAddons.responseType,
              textLabel: serviceAddons.textLabel,
              requiresAddonId: serviceAddons.requiresAddonId,
            })
            .from(serviceAddons)
            .where(and(...clauses))
            .orderBy(serviceAddons.sortOrder, serviceAddons.name)
            .execute(),
          this.getStoreCurrency(storeId),
        ]);

        return rows.map((row) => ({ ...row, currency }));
      },
    );
  }

  /** Guards requiresAddonId: must point at another active addon in the same store. */
  private async assertValidRequiresAddon(
    companyId: string,
    storeId: string,
    requiresAddonId: string,
    selfId?: string,
  ) {
    if (requiresAddonId === selfId) {
      throw new BadRequestException('An add-on cannot require itself');
    }

    const target = await this.db.query.serviceAddons.findFirst({
      where: and(
        eq(serviceAddons.companyId, companyId),
        eq(serviceAddons.storeId, storeId),
        eq(serviceAddons.id, requiresAddonId),
        isNull(serviceAddons.deletedAt),
      ),
      columns: { id: true },
    });

    if (!target) {
      throw new BadRequestException('Required add-on not found');
    }
  }

  async create(
    companyId: string,
    dto: CreateServiceAddonInput,
    user?: User,
    ip?: string,
  ) {
    if (dto.requiresAddonId) {
      await this.assertValidRequiresAddon(
        companyId,
        dto.storeId,
        dto.requiresAddonId,
      );
    }

    const [created] = await this.db
      .insert(serviceAddons)
      .values({
        companyId,
        storeId: dto.storeId,
        name: dto.name,
        description: dto.description ?? null,
        priceMinor: dto.priceMinor,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
        requiresText: dto.requiresText ?? false,
        responseType: dto.responseType ?? 'text',
        textLabel: dto.textLabel ?? null,
        requiresAddonId: dto.requiresAddonId ?? null,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'service_addon',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created service add-on',
        changes: { companyId, storeId: created.storeId, name: created.name },
      });
    }

    const currency = await this.getStoreCurrency(created.storeId);
    return { ...created, currency };
  }

  async update(
    companyId: string,
    addonId: string,
    dto: UpdateServiceAddonInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, addonId);

    if (dto.requiresAddonId) {
      await this.assertValidRequiresAddon(
        companyId,
        existing.storeId,
        dto.requiresAddonId,
        addonId,
      );
    }

    const [updated] = await this.db
      .update(serviceAddons)
      .set({
        name: dto.name ?? existing.name,
        description:
          dto.description !== undefined
            ? dto.description
            : existing.description,
        priceMinor: dto.priceMinor ?? existing.priceMinor,
        sortOrder: dto.sortOrder ?? existing.sortOrder,
        isActive: dto.isActive === undefined ? existing.isActive : dto.isActive,
        requiresText:
          dto.requiresText === undefined
            ? existing.requiresText
            : dto.requiresText,
        responseType:
          dto.responseType === undefined
            ? existing.responseType
            : dto.responseType,
        textLabel:
          dto.textLabel !== undefined ? dto.textLabel : existing.textLabel,
        requiresAddonId:
          dto.requiresAddonId !== undefined
            ? dto.requiresAddonId
            : existing.requiresAddonId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(serviceAddons.companyId, companyId),
          eq(serviceAddons.id, addonId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Service add-on not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'service_addon',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated service add-on',
        changes: { before: existing, after: updated },
      });
    }

    const currency = await this.getStoreCurrency(updated.storeId);
    return { ...updated, currency };
  }

  async delete(companyId: string, addonId: string, user?: User, ip?: string) {
    const existing = await this.findByIdOrThrow(companyId, addonId);

    const dependent = await this.db.query.serviceAddons.findFirst({
      where: and(
        eq(serviceAddons.companyId, companyId),
        eq(serviceAddons.requiresAddonId, addonId),
        isNull(serviceAddons.deletedAt),
      ),
      columns: { id: true },
    });

    if (dependent) {
      throw new BadRequestException(
        'Another add-on requires this one — update or delete it first',
      );
    }

    const [deleted] = await this.db
      .update(serviceAddons)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(serviceAddons.companyId, companyId),
          eq(serviceAddons.id, addonId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Service add-on not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'service_addon',
        entityId: addonId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted service add-on',
        changes: { companyId, storeId: existing.storeId, name: existing.name },
      });
    }

    return { success: true };
  }

  async reorder(
    companyId: string,
    storeId: string,
    items: { addonId: string; sortOrder: number }[],
  ) {
    if (!items.length) return { success: true };

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        await tx
          .update(serviceAddons)
          .set({ sortOrder: item.sortOrder, updatedAt: new Date() })
          .where(
            and(
              eq(serviceAddons.companyId, companyId),
              eq(serviceAddons.storeId, storeId),
              eq(serviceAddons.id, item.addonId),
            ),
          )
          .execute();
      }
    });

    await this.cache.bumpCompanyVersion(companyId);

    return { success: true };
  }
}
