// src/domains/iam/permissions/permissions.service.ts
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, users } from 'src/infrastructure/drizzle/schema';
import { PermissionsRegistryService } from './permissions-registry.service';
import { CompanyAccessService } from './company-access.service';
import { User } from 'src/channels/admin/common/types/user.type';

@Injectable()
export class PermissionsService {
  /**
   * Entry point / facade.
   * Callers keep using PermissionsService, but logic is split into:
   * - PermissionsRegistryService (global permissions)
   * - CompanyAccessService (roles + role-permissions + summaries)
   */
  constructor(
    private readonly registry: PermissionsRegistryService,
    private readonly access: CompanyAccessService,
    @Inject(DRIZZLE) private readonly db: db,
  ) {}

  /**
   * The effective permissions for a signed-in user, looked up by id.
   *
   * The JWT carries only sub and email, so the role, plan and trial dates
   * this depends on are read here rather than trusted from the request.
   */
  async getEffectivePermissionsForCurrentUser(
    userId: string,
  ): Promise<string[]> {
    const [row] = await this.db
      .select({
        roleId: users.companyRoleId,
        plan: companies.plan,
        trialEndsAt: companies.trialEndsAt,
      })
      .from(users)
      .leftJoin(companies, eq(companies.id, users.companyId))
      .where(eq(users.id, userId))
      .limit(1);

    if (!row?.roleId) throw new UnauthorizedException('User has no role');

    return this.getEffectivePermissionsForUser({
      roleId: row.roleId,
      plan: row.plan,
      trialEndsAt: row.trialEndsAt,
    });
  }

  // -----------------------------
  // Global permissions
  // -----------------------------
  create() {
    return this.registry.create();
  }

  findAll() {
    return this.registry.findAll();
  }

  findOne(id: string) {
    return this.registry.findOne(id);
  }

  // -----------------------------
  // Roles
  // -----------------------------
  createRole(params: {
    companyId: string;
    name: string;
    displayName: string;
    isSystem?: boolean;
  }) {
    return this.access.createRole(params);
  }

  createDefaultRoles(companyId: string) {
    return this.access.createDefaultRoles(companyId);
  }

  getRolesByCompany(companyId: string) {
    return this.access.getRolesByCompany(companyId);
  }

  updateRole(companyId: string, roleId: string, name: any) {
    return this.access.updateRole(companyId, roleId, name);
  }

  getRoleById(roleId: string) {
    return this.access.getRoleById(roleId);
  }

  // -----------------------------
  // Role ↔ Permission mapping
  // -----------------------------
  assignPermissionToRole(
    companyId: string,
    roleId: string,
    permissionId: string,
  ) {
    return this.access.assignPermissionToRole(companyId, roleId, permissionId);
  }

  seedDefaultPermissionsForCompany(companyId: string) {
    return this.access.seedDefaultPermissionsForCompany(companyId);
  }

  syncAllCompanyPermissions() {
    return this.access.syncAllCompanyPermissions();
  }

  // -----------------------------
  // Lookups
  // -----------------------------
  getLoginPermissionsByRole(companyId: string, roleId: string) {
    return this.access.getLoginPermissionsByRole(companyId, roleId);
  }

  getPermissionsByRole(companyId: string, roleId: string) {
    return this.access.getPermissionsByRole(companyId, roleId);
  }

  getPermissionsForUser(user: User) {
    return this.access.getPermissionsForUser(user);
  }

  getPermissionKeysForUser(roleId: string) {
    return this.access.getPermissionKeysForUser(roleId);
  }

  /**
   * The permission list the admin UI works from: the role's own keys plus
   * plan and trial tags.
   *
   * Shared with login rather than duplicated, because the two must agree.
   * If a session is issued with one list and the client later fetches a
   * different one, plan-gated UI silently disagrees with itself.
   */
  async getEffectivePermissionsForUser(input: {
    roleId: string;
    plan?: string | null;
    trialEndsAt?: Date | string | null;
  }): Promise<string[]> {
    const keys = await this.getPermissionKeysForUser(input.roleId);

    const now = Date.now();
    const MS_IN_DAY = 24 * 60 * 60 * 1000;

    const trialEndsAtMs = input.trialEndsAt
      ? new Date(input.trialEndsAt).getTime()
      : null;

    const trialDaysLeft = trialEndsAtMs
      ? Math.max(0, Math.ceil((trialEndsAtMs - now) / MS_IN_DAY))
      : null;

    const trialActive = !!trialEndsAtMs && trialEndsAtMs > now;

    const tags = [
      input.plan ? `plan.${input.plan}` : 'plan.free',
      trialActive ? 'trial.active' : 'trial.expired',
      ...(typeof trialDaysLeft === 'number'
        ? [`trial.days_left:${trialDaysLeft}`]
        : []),
    ];

    return Array.from(new Set([...keys, ...tags]));
  }

  getCompanyPermissionsSummary(companyId: string) {
    return this.access.getCompanyPermissionsSummary(companyId);
  }

  updateCompanyRolePermissions(
    rolePermissions: Record<string, string[]>,
    user: User,
    ip: string,
  ) {
    return this.access.updateCompanyRolePermissions(rolePermissions, user, ip);
  }

  createCompanyRole({
    companyId,
    baseRoleId,
    displayName,
    permissionIds,
  }: {
    companyId: string;
    baseRoleId?: string;
    displayName: string;
    permissionIds: string[];
  }) {
    return this.access.createCompanyRole({
      companyId,
      baseRoleId,
      displayName,
      permissionIds,
    });
  }

  seedNewSystemRolesForAllCompanies() {
    return this.access.seedNewSystemRolesForAllCompanies();
  }
}
