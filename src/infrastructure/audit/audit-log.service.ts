import { Injectable, Inject } from '@nestjs/common';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { auditLogs } from 'src/infrastructure/drizzle/schema';

/**
 * Writing an audit entry.
 *
 * Infrastructure rather than a domain: twelve domains record actions and not
 * one of them reads them back, so this is a side effect every part of the
 * system needs — the same shape as logging or caching — not a business
 * capability any domain owns.
 *
 * Reading audit logs is a different job with a controller, a permission and
 * a screen behind it. That stays in the audit domain (AuditLogService), which
 * joins users and roles to render who did what.
 */
@Injectable()
export class AuditLogService {
  constructor(@Inject(DRIZZLE) private db: db) {}

  async logAction(params: {
    action: string;
    entity: string;
    userId: string;
    entityId?: string;
    details?: string;
    changes?: any;
    ipAddress?: string;
    correlationId?: string;
    /** Support staff acting in this user's account; omitted otherwise. */
    actingAdminUserId?: string;
  }): Promise<void> {
    await this.db
      .insert(auditLogs)
      .values({
        action: params.action,
        entity: params.entity,
        userId: params.userId,
        entityId: params.entityId,
        details: params.details,
        changes: params.changes,
        ipAddress: params.ipAddress,
        correlationId: params.correlationId,
        actingAdminUserId: params.actingAdminUserId ?? null,
      })
      .execute();
  }

  async bulkLogActions(
    entries: Array<{
      action: string;
      entity: string;
      userId: string;
      entityId?: string;
      details?: string;
      changes?: any;
      ipAddress?: string;
      correlationId?: string;
    }>,
  ): Promise<void> {
    if (!entries || entries.length === 0) {
      return; // Nothing to insert
    }

    await this.db
      .insert(auditLogs)
      .values(
        entries.map((entry) => ({
          action: entry.action,
          entity: entry.entity,
          userId: entry.userId,
          entityId: entry.entityId,
          details: entry.details,
          changes: entry.changes,
          ipAddress: entry.ipAddress,
          correlationId: entry.correlationId,
        })),
      )
      .execute();
  }
}
