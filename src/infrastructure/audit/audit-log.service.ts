import { Injectable, Inject } from '@nestjs/common';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { auditLogs, users } from 'src/infrastructure/drizzle/schema';
import { markAuditHandled } from './audit-context';
import { eq } from 'drizzle-orm';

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
    /**
     * Denormalised so a company's history is a range scan rather than a join
     * through users.
     *
     * Optional because ~30 call sites predate the column. Left unset, it is
     * resolved from the acting user — a lookup rather than nothing, since a
     * row without it never appears in that company's audit view at all.
     */
    companyId?: string;
    entityId?: string;
    details?: string;
    changes?: any;
    ipAddress?: string;
    correlationId?: string;
    /** Support staff acting in this user's account; omitted otherwise. */
    actingAdminUserId?: string;
  }): Promise<void> {
    // Tells the route interceptor this change is already on record, so it
    // doesn't add a second, vaguer row beside this one.
    markAuditHandled();

    const companyId =
      params.companyId ?? (await this.resolveCompanyId(params.userId));

    await this.db
      .insert(auditLogs)
      .values({
        action: params.action,
        entity: params.entity,
        userId: params.userId,
        companyId,
        entityId: params.entityId,
        details: params.details,
        changes: params.changes,
        ipAddress: params.ipAddress,
        correlationId: params.correlationId,
        actingAdminUserId: params.actingAdminUserId ?? null,
      })
      .execute();
  }

  /**
   * The acting user's company, for callers that don't pass one.
   *
   * One indexed lookup on a write path that is already fire-and-forget —
   * cheaper than the alternative, which is an audit row nobody can see.
   */
  private async resolveCompanyId(userId: string): Promise<string | null> {
    if (!userId) return null;
    const [row] = await this.db
      .select({ companyId: users.companyId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();
    return row?.companyId ?? null;
  }

  async bulkLogActions(
    entries: Array<{
      action: string;
      entity: string;
      userId: string;
      companyId?: string;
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

    // Resolved once: a bulk write is one user's batch in practice, and
    // looking the same company up per row would turn one insert into N+1.
    const fallbackCompanyId = entries.some((e) => !e.companyId)
      ? await this.resolveCompanyId(entries[0].userId)
      : null;

    await this.db
      .insert(auditLogs)
      .values(
        entries.map((entry) => ({
          action: entry.action,
          entity: entry.entity,
          userId: entry.userId,
          companyId: entry.companyId ?? fallbackCompanyId,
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
