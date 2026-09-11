import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { serviceCategories, services } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateServiceCategoryInput } from '../input/create-service-category.type';
import { UpdateServiceCategoryInput } from '../input/update-service-category.type';
import { slugify } from 'src/domains/catalog/utils/slugify';

@Injectable()
export class ServiceCategoriesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  async findByIdOrThrow(companyId: string, categoryId: string) {
    const row = await this.db.query.serviceCategories.findFirst({
      where: and(
        eq(serviceCategories.companyId, companyId),
        eq(serviceCategories.id, categoryId),
        isNull(serviceCategories.deletedAt),
      ),
    });

    if (!row) throw new NotFoundException('Service category not found');
    return row;
  }

  async list(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['booking', 'service-categories', storeId],
      async () => {
        const rows = await this.db
          .select({
            id: serviceCategories.id,
            name: serviceCategories.name,
            slug: serviceCategories.slug,
            description: serviceCategories.description,
            sortOrder: serviceCategories.sortOrder,
            isActive: serviceCategories.isActive,
            serviceCount: sql<number>`COUNT(DISTINCT ${services.id})`,
          })
          .from(serviceCategories)
          .leftJoin(
            services,
            and(
              eq(services.companyId, serviceCategories.companyId),
              eq(services.categoryId, serviceCategories.id),
              isNull(services.deletedAt),
            ),
          )
          .where(
            and(
              eq(serviceCategories.companyId, companyId),
              eq(serviceCategories.storeId, storeId),
              isNull(serviceCategories.deletedAt),
            ),
          )
          .groupBy(
            serviceCategories.id,
            serviceCategories.name,
            serviceCategories.slug,
            serviceCategories.description,
            serviceCategories.sortOrder,
            serviceCategories.isActive,
          )
          .orderBy(serviceCategories.sortOrder, serviceCategories.name)
          .execute();

        return rows.map((r) => ({
          ...r,
          serviceCount: Number(r.serviceCount ?? 0),
        }));
      },
    );
  }

  async create(
    companyId: string,
    dto: CreateServiceCategoryInput,
    user?: User,
    ip?: string,
  ) {
    const slug =
      dto.slug && dto.slug.trim().length > 0
        ? slugify(dto.slug)
        : slugify(dto.name);

    const existing = await this.db.query.serviceCategories.findFirst({
      where: and(
        eq(serviceCategories.storeId, dto.storeId),
        eq(serviceCategories.slug, slug),
        isNull(serviceCategories.deletedAt),
      ),
      columns: { id: true },
    });

    if (existing) {
      throw new BadRequestException('Service category slug must be unique');
    }

    const [created] = await this.db
      .insert(serviceCategories)
      .values({
        companyId,
        storeId: dto.storeId,
        name: dto.name,
        slug,
        description: dto.description ?? null,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'service_category',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created service category',
        changes: { companyId, storeId: created.storeId, name: created.name },
      });
    }

    return created;
  }

  async update(
    companyId: string,
    categoryId: string,
    dto: UpdateServiceCategoryInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, categoryId);

    const slug =
      dto.slug !== undefined
        ? slugify(dto.slug || existing.slug)
        : existing.slug;

    if (dto.slug !== undefined && slug !== existing.slug) {
      const conflict = await this.db.query.serviceCategories.findFirst({
        where: and(
          eq(serviceCategories.storeId, existing.storeId),
          eq(serviceCategories.slug, slug),
          isNull(serviceCategories.deletedAt),
        ),
        columns: { id: true },
      });

      if (conflict && conflict.id !== categoryId) {
        throw new BadRequestException('Service category slug must be unique');
      }
    }

    const [updated] = await this.db
      .update(serviceCategories)
      .set({
        name: dto.name ?? existing.name,
        slug,
        description:
          dto.description !== undefined
            ? dto.description
            : existing.description,
        sortOrder: dto.sortOrder ?? existing.sortOrder,
        isActive: dto.isActive === undefined ? existing.isActive : dto.isActive,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(serviceCategories.companyId, companyId),
          eq(serviceCategories.id, categoryId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Service category not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'service_category',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated service category',
        changes: { before: existing, after: updated },
      });
    }

    return updated;
  }

  async delete(
    companyId: string,
    categoryId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, categoryId);

    // Blocks delete while any service is still assigned — same rule as
    // product categories, so a merchant can't silently orphan services.
    const [{ count }] = await this.db
      .select({ count: sql<number>`COUNT(*)` })
      .from(services)
      .where(
        and(
          eq(services.companyId, companyId),
          eq(services.categoryId, categoryId),
          isNull(services.deletedAt),
        ),
      )
      .execute();

    if (Number(count) > 0) {
      throw new BadRequestException(
        'Move or delete the services in this category before deleting it',
      );
    }

    const [deleted] = await this.db
      .update(serviceCategories)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(serviceCategories.companyId, companyId),
          eq(serviceCategories.id, categoryId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Service category not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'service_category',
        entityId: categoryId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted service category',
        changes: { companyId, storeId: existing.storeId, name: existing.name },
      });
    }

    return { success: true };
  }

  async reorder(
    companyId: string,
    storeId: string,
    items: { categoryId: string; sortOrder: number }[],
  ) {
    if (!items.length) return { success: true };

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        await tx
          .update(serviceCategories)
          .set({ sortOrder: item.sortOrder, updatedAt: new Date() })
          .where(
            and(
              eq(serviceCategories.companyId, companyId),
              eq(serviceCategories.storeId, storeId),
              eq(serviceCategories.id, item.categoryId),
            ),
          )
          .execute();
      }
    });

    await this.cache.bumpCompanyVersion(companyId);

    return { success: true };
  }
}
