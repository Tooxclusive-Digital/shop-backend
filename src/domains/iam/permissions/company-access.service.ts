// src/domains/iam/permissions/company-access.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  companies,
  companyRolePermissions,
  companyRoles,
  permissions,
  users,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { DefaultRolePermissions } from './roles';
import { User } from 'src/domains/iam/types/user.type';

/** "sales_lead" -> "Sales Lead". */
const roleDisplayName = (name: string) =>
  name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

@Injectable()
export class CompanyAccessService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
  ) {}

  // -----------------------------
  // Roles
  // -----------------------------
  async createRole(params: {
    companyId: string;
    name: string;
    displayName: string;
    isSystem?: boolean;
  }) {
    const { companyId, name } = params;
    const existingRole = await this.db
      .select()
      .from(companyRoles)
      .where(
        and(
          eq(companyRoles.companyId, companyId),
          eq(companyRoles.name, name as any),
        ),
      )
      .execute();

    if (existingRole.length > 0) {
      throw new BadRequestException(
        `Role ${name} already exists for company ${companyId}`,
      );
    }

    const [role] = await this.db
      .insert(companyRoles)
      .values({
        companyId,
        name: name as any,
        displayName: params.displayName,
        isSystem: params.isSystem,
      })
      .returning()
      .execute();

    await this.cache.del(`company_roles:${companyId}`);
    await this.cache.del(`company_permissions_summary:${companyId}`);
    await this.cache.bumpCompanyVersion(companyId);

    return role;
  }

  /**
   * Seed default roles for a new company.
   *
   * Derived from DefaultRolePermissions rather than listed here: the two
   * had drifted, leaving new companies with four roles while nine were
   * defined, so accountant, sales, marketing, inventory_manager and
   * warehouse_staff could never be assigned. Reading the map means adding
   * a role there seeds it everywhere.
   */
  async createDefaultRoles(companyId: string) {
    const defaultRoles = Object.keys(DefaultRolePermissions);

    const insertedRoles = await this.db
      .insert(companyRoles)
      .values(
        defaultRoles.map((name) => ({
          companyId,
          name: name as any,
          displayName: roleDisplayName(name),
        })),
      )
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return insertedRoles;
  }

  async getRolesByCompany(companyId: string) {
    return this.cache.getOrSetVersioned(companyId, ['roles'], async () => {
      return this.db
        .select({
          id: companyRoles.id,
          name: companyRoles.name,
          displayName: companyRoles.displayName,
          // The role works at every location (locations.all), so the Team
          // pages show that instead of location checkboxes.
          // Spelled out: inside a single-table select drizzle writes columns
          // unqualified, and "id" would be ambiguous with permissions.id.
          allLocations: sql<boolean>`exists (
            select 1
              from company_role_permissions crp
              join permissions p on p.id = crp.permission_id
             where crp.company_role_id = "company_roles"."id"
               and p.key = 'locations.all'
          )`,
        })
        .from(companyRoles)
        .where(eq(companyRoles.companyId, companyId))
        .execute();
    });
  }

  async updateRole(companyId: string, roleId: string, name: string) {
    const role = await this.findRoleById(companyId, roleId);

    const [updatedRole] = await this.db
      .update(companyRoles)
      .set({ name: name as any })
      .where(eq(companyRoles.id, role.id))
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return updatedRole;
  }

  async getRoleById(roleId: string) {
    const role = await this.db.query.companyRoles.findFirst({
      where: eq(companyRoles.id, roleId),
    });

    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  private async findRoleById(companyId: string, roleId: string) {
    const role = await this.db.query.companyRoles.findFirst({
      where: and(
        eq(companyRoles.companyId, companyId),
        eq(companyRoles.id, roleId),
      ),
    });

    if (!role) {
      throw new NotFoundException(`Role not found for company ${companyId}`);
    }

    return role;
  }

  // -----------------------------
  // Role ↔ Permission mapping
  // -----------------------------
  async assignPermissionToRole(
    companyId: string,
    roleId: string,
    permissionId: string,
  ) {
    await this.findRoleById(companyId, roleId);

    const perm = await this.db
      .select()
      .from(permissions)
      .where(eq(permissions.id, permissionId))
      .execute();

    if (perm.length === 0) throw new NotFoundException('Permission not found');

    const already = await this.db
      .select()
      .from(companyRolePermissions)
      .where(
        and(
          eq(companyRolePermissions.companyRoleId, roleId),
          eq(companyRolePermissions.permissionId, permissionId),
        ),
      )
      .execute();

    if (already.length > 0) {
      throw new BadRequestException(
        `Permission ${permissionId} is already assigned to role ${roleId}`,
      );
    }

    const [assignment] = await this.db
      .insert(companyRolePermissions)
      .values({ companyRoleId: roleId, permissionId })
      .returning()
      .execute();

    await this.cache.del(`company_roles:${companyId}`);
    await this.cache.del(`role_permissions:${roleId}`);
    await this.cache.del(`company_permissions_summary:${companyId}`);
    await this.cache.bumpCompanyVersion(companyId);

    return assignment;
  }

  public async seedDefaultPermissionsForCompany(
    companyId: string,
  ): Promise<void> {
    // isSystem distinguishes our built-in roles (sales, manager, etc.) from
    // roles a merchant created/customized themselves — only system roles
    // get reconciled against DefaultRolePermissions; custom roles are
    // never touched here.
    const systemRoles = await this.db
      .select({
        id: companyRoles.id,
        name: companyRoles.name,
      })
      .from(companyRoles)
      .where(
        and(
          eq(companyRoles.companyId, companyId),
          eq(companyRoles.isSystem, true),
        ),
      )
      .execute();

    const roles = await this.getRolesByCompany(companyId);

    const existingRows = await this.db
      .select({
        roleId: companyRolePermissions.companyRoleId,
        permId: companyRolePermissions.permissionId,
      })
      .from(companyRolePermissions)
      .innerJoin(
        companyRoles,
        eq(companyRoles.id, companyRolePermissions.companyRoleId),
      )
      .where(eq(companyRoles.companyId, companyId))
      .execute();

    const alreadySet = new Set<string>();
    for (const r of existingRows) alreadySet.add(`${r.roleId}|${r.permId}`);

    const allPermissions = await this.db.select().from(permissions).execute();
    const permKeyToId = new Map<string, string>(
      allPermissions.map((p) => [p.key, p.id]),
    );

    const toInsert: Array<{ roleId: string; permissionId: string }> = [];

    for (const role of roles) {
      const permittedKeys = (DefaultRolePermissions as any)[role.name] || [];
      for (const permissionKey of permittedKeys) {
        const permId = permKeyToId.get(permissionKey);
        if (!permId) continue;

        const lookup = `${role.id}|${permId}`;
        if (alreadySet.has(lookup)) continue;

        toInsert.push({ roleId: role.id, permissionId: permId });
      }
    }

    if (toInsert.length > 0) {
      const CHUNK = 1000;
      for (let i = 0; i < toInsert.length; i += CHUNK) {
        const chunk = toInsert.slice(i, i + CHUNK);
        await this.db
          .insert(companyRolePermissions)
          .values(
            chunk.map((x) => ({
              companyRoleId: x.roleId,
              permissionId: x.permissionId,
            })),
          )
          .onConflictDoNothing()
          .execute();
      }
    }

    // Revoke: for system roles only, remove any granted permission that is
    // no longer in that role's default list (e.g. analytics.read dropped
    // from sales) — the insert loop above is additive-only and would never
    // otherwise reflect a permission being taken away in code.
    const toRevoke: Array<{ roleId: string; permId: string }> = [];
    const permIdToKey = new Map<string, string>(
      allPermissions.map((p) => [p.id, p.key]),
    );
    const rowsByRole = new Map<string, typeof existingRows>();
    for (const r of existingRows) {
      const list = rowsByRole.get(r.roleId);
      if (list) list.push(r);
      else rowsByRole.set(r.roleId, [r]);
    }

    for (const role of systemRoles) {
      const permittedKeys = new Set(
        (DefaultRolePermissions as any)[role.name] || [],
      );
      for (const r of rowsByRole.get(role.id) ?? []) {
        const permKey = permIdToKey.get(r.permId);
        if (permKey && !permittedKeys.has(permKey)) {
          toRevoke.push({ roleId: r.roleId, permId: r.permId });
        }
      }
    }

    // Batched: one DELETE per role instead of one per (role, perm) pair.
    if (toRevoke.length > 0) {
      const revokeByRole = new Map<string, string[]>();
      for (const { roleId, permId } of toRevoke) {
        const list = revokeByRole.get(roleId);
        if (list) list.push(permId);
        else revokeByRole.set(roleId, [permId]);
      }

      for (const [roleId, permIds] of revokeByRole) {
        await this.db
          .delete(companyRolePermissions)
          .where(
            and(
              eq(companyRolePermissions.companyRoleId, roleId),
              inArray(companyRolePermissions.permissionId, permIds),
            ),
          )
          .execute();
      }
    }

    if (toInsert.length > 0 || toRevoke.length > 0) {
      await this.cache.bumpCompanyVersion(companyId);
    }
  }

  async syncAllCompanyPermissions() {
    const allCompanies = await this.db.select().from(companies).execute();
    for (const company of allCompanies) {
      await this.seedDefaultPermissionsForCompany(company.id);
      await this.cache.bumpCompanyVersion(company.id);
    }
  }

  // -----------------------------
  // Lookups
  // -----------------------------
  async getLoginPermissionsByRole(companyId: string, roleId: string) {
    const loginKeys = ['auth.login', 'dashboard.access'];

    return this.cache.getOrSetVersioned(
      companyId,
      ['role', roleId, 'login-gates'],
      async () => {
        return this.db
          .select({ key: permissions.key })
          .from(companyRolePermissions)
          .innerJoin(
            permissions,
            eq(companyRolePermissions.permissionId, permissions.id),
          )
          .where(
            and(
              eq(companyRolePermissions.companyRoleId, roleId),
              inArray(permissions.key, loginKeys),
            ),
          )
          .execute();
      },
    );
  }

  async getPermissionsByRole(companyId: string, roleId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['role', roleId, 'permissions'],
      async () => {
        return this.db
          .select({ key: permissions.key })
          .from(companyRolePermissions)
          .innerJoin(
            permissions,
            eq(companyRolePermissions.permissionId, permissions.id),
          )
          .where(eq(companyRolePermissions.companyRoleId, roleId))
          .execute();
      },
    );
  }

  async getPermissionsForUser(user: User) {
    const cacheKey = `user_permissions:${user.companyId}:${user.id}`;

    return this.cache.getOrSetCache(cacheKey, async () => {
      const dbUser = await this.db.query.users.findFirst({
        where: eq(users.id, user.id),
      });

      if (!dbUser) return [];
      return this.getPermissionsByRole(dbUser.companyId, dbUser.companyRoleId);
    });
  }

  async getPermissionKeysForUser(roleId: string): Promise<string[]> {
    const role = await this.db.query.companyRoles.findFirst({
      where: eq(companyRoles.id, roleId),
      columns: { id: true, companyId: true },
    });

    if (!role) return [];

    return this.cache.getOrSetVersioned(
      role.companyId,
      ['role', roleId, 'permission-keys'],
      async () => {
        const rows = await this.db
          .select({ permissionKey: permissions.key })
          .from(companyRolePermissions)
          .innerJoin(
            permissions,
            eq(companyRolePermissions.permissionId, permissions.id),
          )
          .where(eq(companyRolePermissions.companyRoleId, roleId))
          .execute();

        return rows.map((p) => p.permissionKey);
      },
    );
  }

  async getCompanyPermissionsSummary(companyId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['permissions-summary'],
      async () => {
        const roles = await this.db
          .select({
            id: companyRoles.id,
            name: companyRoles.name,
            displayName: companyRoles.displayName,
          })
          .from(companyRoles)
          .where(eq(companyRoles.companyId, companyId))
          .execute();

        const allPerms = await this.db
          .select({ id: permissions.id, key: permissions.key })
          .from(permissions)
          .execute();

        const assigned = await this.db
          .select({
            roleId: companyRolePermissions.companyRoleId,
            permissionId: companyRolePermissions.permissionId,
          })
          .from(companyRolePermissions)
          .innerJoin(
            companyRoles,
            eq(companyRoles.id, companyRolePermissions.companyRoleId),
          )
          .where(eq(companyRoles.companyId, companyId))
          .execute();

        const rolePermissionsMap: Record<string, string[]> = {};
        for (const r of roles) rolePermissionsMap[r.id] = [];
        for (const a of assigned)
          rolePermissionsMap[a.roleId]?.push(a.permissionId);

        return {
          roles,
          permissions: allPerms,
          rolePermissions: rolePermissionsMap,
        };
      },
    );
  }

  async updateCompanyRolePermissions(
    rolePermissions: Record<string, string[]>,
    user: User,
    ip: string,
  ) {
    const roles = await this.getRolesByCompany(user.companyId);

    for (const role of roles) {
      const permissionIds = rolePermissions[role.id] || [];

      await this.db
        .delete(companyRolePermissions)
        .where(eq(companyRolePermissions.companyRoleId, role.id))
        .execute();

      if (permissionIds.length > 0) {
        await this.db
          .insert(companyRolePermissions)
          .values(
            permissionIds.map((permissionId) => ({
              companyRoleId: role.id,
              permissionId,
            })),
          )
          .execute();
      }

      await this.auditService.logAction({
        action: 'update',
        entity: 'permissions',
        entityId: role.id,
        userId: user.id,
        details: 'Updated permissions for role',
        ipAddress: ip,
        changes: {
          roleId: role.id,
          permissions: permissionIds,
          companyId: user.companyId,
          roleName: role.name,
        },
      });

      await this.cache.bumpCompanyVersion(user.companyId);
    }

    await this.cache.bumpCompanyVersion(user.companyId);
  }

  async createCompanyRole(params: {
    companyId: string;
    displayName: string;
    baseRoleId?: string;
    permissionIds: string[];
  }) {
    const role = await this.createRole({
      companyId: params.companyId,
      name: `custom_${crypto.randomUUID()}`,
      displayName: params.displayName,
    });

    // clone permissions from base role (optional)
    if (params.baseRoleId) {
      await this.cloneRolePermissions(params.baseRoleId, role.id);
    }

    // override permissions
    await this.db
      .delete(companyRolePermissions)
      .where(eq(companyRolePermissions.companyRoleId, role.id))
      .execute();

    await this.db.insert(companyRolePermissions).values(
      params.permissionIds.map((pid) => ({
        companyRoleId: role.id,
        permissionId: pid,
      })),
    );

    return role;
  }

  private async cloneRolePermissions(
    sourceRoleId: string,
    targetRoleId: string,
  ) {
    const rows = await this.db
      .select({ permissionId: companyRolePermissions.permissionId })
      .from(companyRolePermissions)
      .where(eq(companyRolePermissions.companyRoleId, sourceRoleId))
      .execute();

    if (rows.length === 0) return;

    await this.db
      .insert(companyRolePermissions)
      .values(
        rows.map((r) => ({
          companyRoleId: targetRoleId,
          permissionId: r.permissionId,
        })),
      )
      .onConflictDoNothing()
      .execute();
  }

  async seedNewSystemRolesForAllCompanies() {
    const allCompanies = await this.db.select().from(companies);

    for (const company of allCompanies) {
      await this.seedMissingSystemRolesForCompany(company.id);
    }

    return { success: true };
  }

  /**
   * Create any system role a company is missing.
   *
   * Derived from DefaultRolePermissions rather than a hardcoded list —
   * that list had already drifted once, and a second copy would drift
   * again the next time a role is added.
   */
  async seedMissingSystemRolesForCompany(companyId: string) {
    const systemRolesToEnsure = Object.entries(DefaultRolePermissions)
      // Owner is created with the company; re-seeding it would be a no-op
      // at best and could reset a deliberately customised role.
      .filter(([name]) => name !== 'owner')
      .map(([name, permissions]) => ({
        name,
        displayName: roleDisplayName(name),
        permissions,
      }));

    for (const roleDef of systemRolesToEnsure) {
      await this.ensureSystemRoleWithPermissions(companyId, roleDef);
    }
  }

  async ensureSystemRoleWithPermissions(
    companyId: string,
    roleDef: {
      name: string;
      displayName: string;
      permissions: string[];
    },
  ) {
    await this.db.transaction(async (tx) => {
      // 1) find existing role by company + system role name
      let role = await tx.query.companyRoles.findFirst({
        where: (companyRoles, { and, eq }) =>
          and(
            eq(companyRoles.companyId, companyId),
            eq(companyRoles.name, roleDef.name),
          ),
      });

      // 2) create if missing
      if (!role) {
        const inserted = await tx
          .insert(companyRoles)
          .values({
            companyId,
            name: roleDef.name,
            displayName: roleDef.displayName,
            isSystem: true,
          })
          .returning();

        role = inserted[0];
      }

      // 3) load permission IDs from permission keys
      const permissionRows = await tx
        .select()
        .from(permissions)
        .where(inArray(permissions.key, roleDef.permissions));

      const permissionIds = permissionRows.map((p) => p.id);

      // 4) find existing mappings
      const existingMappings = await tx
        .select()
        .from(companyRolePermissions)
        .where(eq(companyRolePermissions.companyRoleId, role.id));

      const existingPermissionIds = new Set(
        existingMappings.map((rp) => rp.permissionId),
      );

      // 5) insert only missing mappings
      const missingMappings = permissionIds
        .filter((permissionId) => !existingPermissionIds.has(permissionId))
        .map((permissionId) => ({
          companyRoleId: role.id,
          permissionId,
        }));

      if (missingMappings.length > 0) {
        await tx.insert(companyRolePermissions).values(missingMappings);
      }
    });
  }
}
