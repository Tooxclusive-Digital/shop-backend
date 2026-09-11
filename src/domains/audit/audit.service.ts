// src/modules/audit/audit.service.ts
import { Injectable, Inject } from '@nestjs/common';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { desc, eq, sql, and } from 'drizzle-orm';
import {
  auditLogs,
  companyRoles,
  users,
} from 'src/infrastructure/drizzle/schema';

/**
 * Reading audit logs — the admin audit screen.
 *
 * Writing them moved to infrastructure (AuditLogService): twelve domains
 * record actions and none read them back, so recording is a cross-cutting
 * side effect rather than something this domain owns. What's left here is a
 * real feature, joining users and roles to show who did what.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(DRIZZLE) private db: db) {}

  /**
   * @param opts.limit Page size. Bounded because every mutation is now
   *   recorded, not just the handful of routes that opted in — an unbounded
   *   select would grow into a timeout as a company's history accumulates.
   */
  async getAuditLogs(
    companyId: string,
    opts?: { limit?: number; offset?: number; entity?: string },
  ) {
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
    const offset = Math.max(opts?.offset ?? 0, 0);

    return (
      this.db
        .select({
          id: auditLogs.id,
          timestamp: auditLogs.timestamp,
          entity: auditLogs.entity,
          entityId: auditLogs.entityId,
          action: auditLogs.action,
          details: auditLogs.details,
          changes: auditLogs.changes,
          ipAddress: auditLogs.ipAddress,
          name: sql`${users.firstName} || ' ' || ${users.lastName}`,
          role: companyRoles.name,
        })
        .from(auditLogs)
        // Left joins: an entry outlives its user (userId cascades on delete),
        // and losing the actor shouldn't erase the record of what happened.
        // The inner joins this replaced silently dropped those rows.
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .leftJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
        // Filtered on the denormalised column, not through the join — that's
        // what makes this a range scan on (company_id, timestamp) rather than
        // a walk through other companies' rows.
        .where(
          opts?.entity
            ? and(
                eq(auditLogs.companyId, companyId),
                eq(auditLogs.entity, opts.entity),
              )
            : eq(auditLogs.companyId, companyId),
        )
        .orderBy(desc(auditLogs.timestamp))
        .limit(limit)
        .offset(offset)
        .execute()
    );
  }

  async getLoginAudit(companyId: string) {
    return this.db
      .select({
        id: auditLogs.id,
        timestamp: auditLogs.timestamp,
        entity: auditLogs.entity,
        entityId: auditLogs.entityId,
        action: auditLogs.action,
        details: auditLogs.details,
        changes: auditLogs.changes,
        ipAddress: auditLogs.ipAddress,
        name: sql`${users.firstName} || ' ' || ${users.lastName}`,
        role: companyRoles.name,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.userId, users.id))
      .leftJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(
        and(
          eq(auditLogs.companyId, companyId),
          eq(auditLogs.entity, 'Authentication'),
        ),
      )
      .orderBy(desc(auditLogs.timestamp))
      .execute();
  }
}
