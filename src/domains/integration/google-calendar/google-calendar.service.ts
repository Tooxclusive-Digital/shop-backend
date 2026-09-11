// src/domains/integration/google-calendar/google-calendar.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import type { User } from 'src/domains/iam/types/user.type';
import { googleCalendarConnections } from 'src/infrastructure/drizzle/schema';
import { UpsertGoogleCalendarConnectionInput } from './inputs/upsert-google-calendar-connect';
import { UpdateGoogleCalendarConnectionInput } from './inputs/update-google-calendar-connect';
import { getGoogleTokenUrl } from './google-calendar.oauth';
import axios from 'axios';

@Injectable()
export class GoogleCalendarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
  ) {}

  async isEnabled(companyId: string, storeId: string): Promise<boolean> {
    const rows = await this.db
      .select({ isActive: googleCalendarConnections.isActive })
      .from(googleCalendarConnections)
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .limit(1)
      .execute();

    return rows[0]?.isActive ?? false;
  }

  /* ---------------------------------- */
  /* Admin: upsert connection            */
  /* ---------------------------------- */
  async upsertForStore(
    companyId: string,
    storeId: string,
    dto: UpsertGoogleCalendarConnectionInput,
    user: User,
    ip: string,
  ) {
    if (!dto.refreshToken?.trim()) {
      throw new BadRequestException('refreshToken is required');
    }

    const now = new Date();

    const [row] = await this.db
      .insert(googleCalendarConnections)
      .values({
        companyId,
        storeId,
        refreshToken: dto.refreshToken,
        googleAccountEmail: dto.googleAccountEmail ?? null,
        googleCalendarId: dto.googleCalendarId ?? 'primary',
        accessToken: dto.accessToken ?? null,
        accessTokenExpiresAt: dto.accessTokenExpiresAt ?? null,
        isActive: dto.isActive ?? true,
        lastError: null,
        disconnectedAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [googleCalendarConnections.storeId], // relies on uq_google_calendar_connections_store
        set: {
          companyId,
          refreshToken: dto.refreshToken,
          googleAccountEmail: dto.googleAccountEmail ?? null,
          googleCalendarId: dto.googleCalendarId ?? 'primary',
          accessToken: dto.accessToken ?? null,
          accessTokenExpiresAt: dto.accessTokenExpiresAt ?? null,
          isActive: dto.isActive ?? true,
          lastError: null,
          disconnectedAt: null,
          updatedAt: now,
        },
      })
      .returning()
      .execute();

    await this.auditService.logAction({
      action: 'upsert',
      entity: 'google_calendar_connections',
      entityId: row.id,
      userId: user.id,
      details: 'Upserted Google Calendar connection',
      ipAddress: ip,
      changes: {
        companyId,
        storeId,
        googleAccountEmail: row.googleAccountEmail,
        isActive: row.isActive,
      },
    });

    await this.cache.bumpCompanyVersion(companyId);
    return row;
  }

  /* ---------------------------------- */
  /* Internal: get a valid access token  */
  /* ---------------------------------- */
  async getValidAccessToken(companyId: string, storeId: string) {
    // Bypass cache, always read fresh from DB.
    const rows = await this.db
      .select()
      .from(googleCalendarConnections)
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .limit(1)
      .execute();

    const connection = rows[0];
    if (!connection) throw new Error('Google Calendar not connected');

    const now = new Date();
    const expiresAt = connection.accessTokenExpiresAt
      ? new Date(connection.accessTokenExpiresAt)
      : null;

    // Add 60s buffer so we refresh before it actually expires.
    const bufferMs = 60 * 1000;
    const isValid =
      connection.accessToken &&
      expiresAt instanceof Date &&
      !Number.isNaN(expiresAt.getTime()) &&
      expiresAt.getTime() - now.getTime() > bufferMs;

    if (isValid) return connection.accessToken as string;

    const refreshed = await this.refreshAccessToken({
      refreshToken: connection.refreshToken,
    });

    const refreshedExpiresAt = new Date(refreshed.expiresAt);
    if (Number.isNaN(refreshedExpiresAt.getTime())) {
      throw new Error('Invalid expiry from Google');
    }

    await this.db
      .update(googleCalendarConnections)
      .set({
        accessToken: refreshed.accessToken,
        accessTokenExpiresAt: refreshedExpiresAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    return refreshed.accessToken;
  }

  async findAllForStore(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['google-calendar', 'store', storeId, 'all'],
      async () => {
        return this.db
          .select()
          .from(googleCalendarConnections)
          .where(
            and(
              eq(googleCalendarConnections.companyId, companyId),
              eq(googleCalendarConnections.storeId, storeId),
            ),
          )
          .orderBy(asc(googleCalendarConnections.connectedAt))
          .execute();
      },
    );
  }

  /* ---------------------------------- */
  /* Admin: get one for store            */
  /* ---------------------------------- */
  async findForStore(companyId: string, storeId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['google-calendar', 'store', storeId, 'one'],
      async () => {
        const rows = await this.db
          .select()
          .from(googleCalendarConnections)
          .where(
            and(
              eq(googleCalendarConnections.companyId, companyId),
              eq(googleCalendarConnections.storeId, storeId),
            ),
          )
          .execute();

        if (rows.length === 0) {
          throw new NotFoundException('Google Calendar connection not found');
        }

        return rows[0];
      },
    );
  }

  // Non-throwing variant for internal callers (sync service) that should
  // silently skip when there's no connection, rather than treating "not
  // connected" as an error.
  async findActiveForStoreOrNull(companyId: string, storeId: string) {
    const rows = await this.db
      .select()
      .from(googleCalendarConnections)
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
          eq(googleCalendarConnections.isActive, true),
        ),
      )
      .limit(1)
      .execute();

    return rows[0] ?? null;
  }

  /* ---------------------------------- */
  /* Admin: update connection for store  */
  /* ---------------------------------- */
  async updateForStore(
    companyId: string,
    storeId: string,
    dto: UpdateGoogleCalendarConnectionInput,
    user?: User,
    ip?: string,
  ) {
    const [updated] = await this.db
      .update(googleCalendarConnections)
      .set({
        ...(dto.refreshToken !== undefined
          ? { refreshToken: dto.refreshToken }
          : {}),
        ...(dto.googleAccountEmail !== undefined
          ? { googleAccountEmail: dto.googleAccountEmail }
          : {}),
        ...(dto.googleCalendarId !== undefined
          ? { googleCalendarId: dto.googleCalendarId }
          : {}),
        ...(dto.accessToken !== undefined
          ? { accessToken: dto.accessToken }
          : {}),
        ...(dto.accessTokenExpiresAt !== undefined
          ? { accessTokenExpiresAt: dto.accessTokenExpiresAt }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.lastError !== undefined ? { lastError: dto.lastError } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .returning()
      .execute();

    if (!updated)
      throw new NotFoundException('Google Calendar connection not found');

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'google_calendar_connections',
        entityId: updated.id,
        userId: user.id,
        details: 'Updated Google Calendar connection',
        ipAddress: ip,
        changes: {
          companyId,
          storeId,
          googleAccountEmail: updated.googleAccountEmail,
          isActive: updated.isActive,
        },
      });
    }

    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }

  /* ---------------------------------- */
  /* Admin: enable/disable               */
  /* ---------------------------------- */
  async setEnabled(
    companyId: string,
    storeId: string,
    enabled: boolean,
    user: User,
    ip: string,
  ) {
    const now = new Date();
    const [updated] = await this.db
      .update(googleCalendarConnections)
      .set({
        isActive: enabled,
        ...(enabled ? { disconnectedAt: null } : { disconnectedAt: now }),
        updatedAt: now,
      })
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .returning()
      .execute();

    if (!updated)
      throw new NotFoundException('Google Calendar connection not found');

    await this.auditService.logAction({
      action: 'update',
      entity: 'google_calendar_connections',
      entityId: updated.id,
      userId: user.id,
      details: enabled
        ? 'Enabled Google Calendar connection'
        : 'Disabled Google Calendar connection',
      ipAddress: ip,
      changes: { companyId, storeId, enabled },
    });

    await this.cache.bumpCompanyVersion(companyId);
    return updated;
  }

  /* ---------------------------------- */
  /* Admin: disconnect (delete row)      */
  /* ---------------------------------- */
  async remove(companyId: string, storeId: string, user: User, ip: string) {
    const [deleted] = await this.db
      .delete(googleCalendarConnections)
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .returning()
      .execute();

    if (!deleted)
      throw new NotFoundException('Google Calendar connection not found');

    await this.auditService.logAction({
      action: 'delete',
      entity: 'google_calendar_connections',
      entityId: deleted.id,
      userId: user.id,
      details: 'Deleted Google Calendar connection',
      ipAddress: ip,
      changes: { companyId, storeId },
    });

    await this.cache.bumpCompanyVersion(companyId);
    return deleted;
  }

  /* ---------------------------------- */
  /* Internal: set last error / synced   */
  /* ---------------------------------- */
  async setLastError(companyId: string, storeId: string, error: string | null) {
    await this.db
      .update(googleCalendarConnections)
      .set({ lastError: error, updatedAt: new Date() })
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
  }

  async touchLastSynced(companyId: string, storeId: string) {
    await this.db
      .update(googleCalendarConnections)
      .set({ lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(googleCalendarConnections.companyId, companyId),
          eq(googleCalendarConnections.storeId, storeId),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
  }

  async refreshAccessToken(params: { refreshToken: string }) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    const res = await axios.post(getGoogleTokenUrl(), null, {
      params: {
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: params.refreshToken,
      },
    });

    const { access_token: accessToken, expires_in: expiresIn } = res.data;

    return {
      accessToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }
}
