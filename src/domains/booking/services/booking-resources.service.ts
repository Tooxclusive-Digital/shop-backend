import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bookingResources,
  bookingResourceServices,
  media,
  services,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateBookingResourceInput } from '../input/create-booking-resource.type';
import { UpdateBookingResourceInput } from '../input/update-booking-resource.type';

@Injectable()
export class BookingResourcesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  // ----------------- Helpers -----------------

  async findByIdOrThrow(companyId: string, resourceId: string) {
    const row = await this.db.query.bookingResources.findFirst({
      where: and(
        eq(bookingResources.companyId, companyId),
        eq(bookingResources.id, resourceId),
      ),
    });

    if (!row) throw new NotFoundException('Resource not found');
    return row;
  }

  private async assertServicesBelongToStore(
    storeId: string,
    serviceIds: string[],
  ) {
    if (!serviceIds.length) return;

    const rows = await this.db
      .select({ id: services.id })
      .from(services)
      .where(
        and(
          eq(services.storeId, storeId),
          inArray(services.id, serviceIds),
          isNull(services.deletedAt),
        ),
      )
      .execute();

    const found = new Set(rows.map((r) => r.id));
    const missing = serviceIds.filter((id) => !found.has(id));

    if (missing.length > 0) {
      throw new BadRequestException(
        `Some services do not belong to this store: ${missing.join(', ')}`,
      );
    }
  }

  private async replaceResourceServices(
    resourceId: string,
    serviceIds: string[],
  ) {
    await this.db
      .delete(bookingResourceServices)
      .where(eq(bookingResourceServices.resourceId, resourceId))
      .execute();

    if (serviceIds.length) {
      await this.db
        .insert(bookingResourceServices)
        .values(serviceIds.map((serviceId) => ({ resourceId, serviceId })))
        .execute();
    }
  }

  // ----------------- Read -----------------

  async list(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['booking', 'resources', storeId],
      async () => {
        return this.db
          .select({
            id: bookingResources.id,
            name: bookingResources.name,
            role: bookingResources.role,
            avatarMediaId: bookingResources.avatarMediaId,
            avatarUrl: media.url,
            timezone: bookingResources.timezone,
            isActive: bookingResources.isActive,
          })
          .from(bookingResources)
          .leftJoin(
            media,
            and(
              eq(media.id, bookingResources.avatarMediaId),
              isNull(media.deletedAt),
            ),
          )
          .where(
            and(
              eq(bookingResources.companyId, companyId),
              eq(bookingResources.storeId, storeId),
            ),
          )
          .orderBy(bookingResources.name)
          .execute();
      },
    );
  }

  async getById(companyId: string, resourceId: string) {
    const resource = await this.findByIdOrThrow(companyId, resourceId);

    // The photo's URL too, as the list has: the edit page shows it, and
    // without it a form saved again would read as having no photo.
    const [assignedServices, avatar] = await Promise.all([
      this.db
        .select({ serviceId: bookingResourceServices.serviceId })
        .from(bookingResourceServices)
        .where(eq(bookingResourceServices.resourceId, resourceId))
        .execute(),
      resource.avatarMediaId
        ? this.db.query.media.findFirst({
            where: and(
              eq(media.id, resource.avatarMediaId),
              isNull(media.deletedAt),
            ),
            columns: { url: true },
          })
        : Promise.resolve(undefined),
    ]);

    return {
      ...resource,
      avatarUrl: avatar?.url ?? null,
      serviceIds: assignedServices.map((s) => s.serviceId),
    };
  }

  // Resources capable of performing a given service — a resource with no
  // explicit rows in bookingResourceServices is assumed able to perform
  // ALL of the store's services (the default single-person-studio case).
  async listCapableOfService(
    companyId: string,
    storeId: string,
    serviceId: string,
  ) {
    const allResources = await this.db
      .select({ id: bookingResources.id })
      .from(bookingResources)
      .where(
        and(
          eq(bookingResources.companyId, companyId),
          eq(bookingResources.storeId, storeId),
          eq(bookingResources.isActive, true),
        ),
      )
      .execute();

    if (!allResources.length) return [];

    const resourceIds = allResources.map((r) => r.id);

    const scopedRows = await this.db
      .select({ resourceId: bookingResourceServices.resourceId })
      .from(bookingResourceServices)
      .where(inArray(bookingResourceServices.resourceId, resourceIds))
      .execute();

    // Resources that have ANY explicit service assignment are scoped —
    // they can only perform services in bookingResourceServices.
    const scopedResourceIds = new Set(scopedRows.map((r) => r.resourceId));

    const explicitlyCapable = await this.db
      .select({ resourceId: bookingResourceServices.resourceId })
      .from(bookingResourceServices)
      .where(
        and(
          eq(bookingResourceServices.serviceId, serviceId),
          inArray(bookingResourceServices.resourceId, resourceIds),
        ),
      )
      .execute();

    const explicitlyCapableIds = new Set(
      explicitlyCapable.map((r) => r.resourceId),
    );

    return resourceIds.filter(
      (id) => !scopedResourceIds.has(id) || explicitlyCapableIds.has(id),
    );
  }

  // ----------------- Create -----------------

  async create(
    companyId: string,
    dto: CreateBookingResourceInput,
    user?: User,
    ip?: string,
  ) {
    if (dto.serviceIds?.length) {
      await this.assertServicesBelongToStore(dto.storeId, dto.serviceIds);
    }

    const [created] = await this.db
      .insert(bookingResources)
      .values({
        companyId,
        storeId: dto.storeId,
        name: dto.name,
        role: dto.role ?? null,
        avatarMediaId: dto.avatarMediaId ?? null,
        timezone: dto.timezone ?? 'Europe/London',
        isActive: dto.isActive ?? true,
      })
      .returning()
      .execute();

    if (dto.serviceIds?.length) {
      await this.replaceResourceServices(created.id, dto.serviceIds);
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'booking_resource',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created booking resource',
        changes: { companyId, storeId: created.storeId, name: created.name },
      });
    }

    return created;
  }

  // ----------------- Update -----------------

  async update(
    companyId: string,
    resourceId: string,
    dto: UpdateBookingResourceInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, resourceId);

    if (dto.serviceIds !== undefined && dto.serviceIds.length) {
      await this.assertServicesBelongToStore(existing.storeId, dto.serviceIds);
    }

    const [updated] = await this.db
      .update(bookingResources)
      .set({
        name: dto.name ?? existing.name,
        role: dto.role !== undefined ? dto.role : existing.role,
        avatarMediaId:
          dto.avatarMediaId === undefined
            ? existing.avatarMediaId
            : dto.avatarMediaId,
        timezone: dto.timezone ?? existing.timezone,
        isActive: dto.isActive === undefined ? existing.isActive : dto.isActive,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(bookingResources.companyId, companyId),
          eq(bookingResources.id, resourceId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Resource not found');

    if (dto.serviceIds !== undefined) {
      await this.replaceResourceServices(resourceId, dto.serviceIds);
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'booking_resource',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated booking resource',
        changes: { before: existing, after: updated },
      });
    }

    return updated;
  }

  // ----------------- Delete -----------------

  async delete(
    companyId: string,
    resourceId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, resourceId);

    // Deactivate rather than hard-delete — appointments FK-restrict on
    // resourceId, so a resource with any booking history can't be removed
    // outright; deactivating hides it from the storefront/admin picker.
    const [updated] = await this.db
      .update(bookingResources)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(
          eq(bookingResources.companyId, companyId),
          eq(bookingResources.id, resourceId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Resource not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'booking_resource',
        entityId: resourceId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deactivated booking resource',
        changes: { companyId, storeId: existing.storeId, name: existing.name },
      });
    }

    return { success: true };
  }
}
