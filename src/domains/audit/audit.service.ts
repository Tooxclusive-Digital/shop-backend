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

  async getAuditLogs(companyId: string) {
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
      .innerJoin(users, eq(auditLogs.userId, users.id))
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.companyId, companyId))
      .orderBy(desc(auditLogs.timestamp))
      .execute();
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
      .innerJoin(users, eq(auditLogs.userId, users.id))
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(
        and(
          eq(users.companyId, companyId),
          eq(auditLogs.entity, 'Authentication'),
        ),
      )
      .orderBy(desc(auditLogs.timestamp))
      .execute();
  }
}
