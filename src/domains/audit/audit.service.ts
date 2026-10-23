// src/modules/audit/audit.service.ts
import { Injectable, Inject } from '@nestjs/common';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { SQL, and, desc, eq, ilike, or, sql } from 'drizzle-orm';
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
/**
 * The largest page the admin table can ask for. Rows carry their `changes`
 * JSON, so this bounds a response at a size a browser handles comfortably.
 */
export const MAX_PAGE_SIZE = 1000;

@Injectable()
export class AuditService {
  constructor(@Inject(DRIZZLE) private db: db) {}

  /**
   * @param opts.limit Page size. Bounded because every mutation is now
   *   recorded, not just the handful of routes that opted in — an unbounded
   *   select would grow into a timeout as a company's history accumulates.
   *
   * The original list, kept for clients that read a bare array. The admin
   * screen now pages through searchAuditLogs instead.
   */
  async getAuditLogs(
    companyId: string,
    opts?: { limit?: number; offset?: number; entity?: string },
  ) {
    const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
    const offset = Math.max(opts?.offset ?? 0, 0);

    return this.selectLogs()
      .where(this.logFilter(companyId, { entity: opts?.entity }))
      .orderBy(desc(auditLogs.timestamp))
      .limit(limit)
      .offset(offset)
      .execute();
  }

  /**
   * One page of the company's audit log, newest first, with the total that
   * matches it so the admin table can page through all of it.
   *
   * Search covers what the table shows: who (the user's name), what (action
   * and entity) and the details line. Matching is case-insensitive.
   */
  async searchAuditLogs(
    companyId: string,
    opts: { limit?: number; offset?: number; entity?: string; search?: string },
  ) {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), MAX_PAGE_SIZE);
    const offset = Math.max(opts.offset ?? 0, 0);
    const where = this.logFilter(companyId, {
      entity: opts.entity,
      search: opts.search,
    });

    const [items, [{ total }]] = await Promise.all([
      this.selectLogs()
        .where(where)
        .orderBy(desc(auditLogs.timestamp), desc(auditLogs.id))
        .limit(limit)
        .offset(offset)
        .execute(),
      // Same joins as the page, since search can match the user's name.
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.userId, users.id))
        .where(where)
        .execute(),
    ]);

    return { items, total: Number(total) || 0, limit, offset };
  }

  private selectLogs() {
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
    );
  }

  /**
   * Filtered on the denormalised company_id, not through the join — that's
   * what makes this a range scan on (company_id, timestamp) rather than a
   * walk through other companies' rows.
   */
  private logFilter(
    companyId: string,
    opts: { entity?: string; search?: string },
  ) {
    const conditions: SQL[] = [eq(auditLogs.companyId, companyId)];
    if (opts.entity) conditions.push(eq(auditLogs.entity, opts.entity));

    const search = opts.search?.trim();
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conditions.push(
        or(
          ilike(auditLogs.action, pattern),
          ilike(auditLogs.entity, pattern),
          ilike(auditLogs.details, pattern),
          sql`(${users.firstName} || ' ' || ${users.lastName}) ILIKE ${pattern}`,
        )!,
      );
    }

    return and(...conditions);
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
