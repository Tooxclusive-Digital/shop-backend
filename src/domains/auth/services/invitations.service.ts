// invitations.service.ts
import {
  Injectable,
  Inject,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  users,
  companyRoles,
} from 'src/infrastructure/drizzle/schema';
import { InvitationService } from 'src/domains/notification/email/services/invitation.service';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';
import { InviteUserInput } from '../inputs';
import { User } from 'src/domains/iam/types/user.type';
import { UserStoreAccessService } from './user-store-access.service';
import { UserLocationsService } from './user-locations.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { assertWithinQuota } from 'src/domains/subscriptions/quota-limit';
import { isDemoCompany } from 'src/domains/companies/utils/demo-company';
import { INVITE_PURPOSE, inviteClaimsFrom } from '../strategies/invite-token';

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly invitationService: InvitationService,
    private readonly permissionsService: PermissionsService,
    private readonly userStoreAccessService: UserStoreAccessService,
    private readonly userLocations: UserLocationsService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * Invite a user to a company.
   * - Uses an existing role (preset or custom) by roleId.
   * - Email shows role.displayName (fallback to role.name).
   * - Token contains email + name + companyId + companyRoleId.
   */
  async inviteUser(dto: InviteUserInput, user: User) {
    const { companyId } = user;
    const [company] = await this.db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId))
      .execute();

    if (!company) {
      throw new BadRequestException('Company not found.');
    }

    // -----------------------------
    // Validate intent
    // -----------------------------
    if (dto.companyRoleId && dto.createRole) {
      throw new BadRequestException(
        'Choose an existing role OR create a new role, not both.',
      );
    }

    if (
      dto.createRole &&
      (!dto.permissionIds || dto.permissionIds.length === 0)
    ) {
      throw new BadRequestException(
        'Permissions are required when creating a role.',
      );
    }

    let roleId: string;

    // -----------------------------
    // Case 1: Assign existing role
    // -----------------------------
    if (dto.companyRoleId) {
      const role = await this.permissionsService.getRoleById(dto.companyRoleId);

      if (role.companyId !== companyId) {
        throw new BadRequestException('Invalid role for this company.');
      }

      roleId = role.id;
    }

    // -----------------------------
    // Case 2: Create role during invite
    // -----------------------------
    else if (dto.createRole) {
      const role = await this.permissionsService.createCompanyRole({
        companyId,
        displayName: dto.roleName ?? 'Custom Role',
        baseRoleId: dto.baseRoleId,
        permissionIds: dto.permissionIds!,
      });

      roleId = role.id;
    }

    // -----------------------------
    // Invalid payload
    // -----------------------------
    else {
      throw new BadRequestException(
        'Either companyRoleId or createRole must be provided.',
      );
    }

    // Checked now, so a bad location fails the invite rather than its
    // acceptance; their stores go in with the store list.
    const locationStoreIds = await this.userLocations.storesOfLocations(
      companyId,
      dto.locationIds ?? [],
    );
    if (
      dto.homeLocationId &&
      !(dto.locationIds ?? []).includes(dto.homeLocationId)
    ) {
      throw new BadRequestException(
        'The home location must be one of the chosen locations.',
      );
    }

    const { inviteLink, roleLabel } = await this.sendInvite({
      companyId,
      companyName: company.name,
      email: dto.email,
      name: dto.name,
      companyRoleId: roleId,
      storeIds: [...new Set([...(dto.storeIds ?? []), ...locationStoreIds])],
      locationIds: dto.locationIds ?? [],
      homeLocationId: dto.homeLocationId ?? null,
      invitedBy: user.id,
    });

    // Inviting someone is granting access to the company's data under a
    // named role — the point at which a new person can act, logged with what
    // they were granted rather than just that an email went out.
    await this.audit.logAction({
      action: 'create',
      entity: 'invitation',
      userId: user.id,
      companyId: user.companyId,
      details: `Invited ${dto.email.toLowerCase()} as ${roleLabel}`,
      changes: {
        email: dto.email.toLowerCase(),
        name: dto.name,
        role: roleLabel,
      },
    });

    return { inviteLink };
  }

  /**
   * The invitation email and its link: the token says who they are, the
   * role, and the stores and locations they get. Also sent when CentaHR
   * gives someone access (CentahrStaffService), where the account exists
   * already: accepting it then lets them choose their password.
   */
  async sendInvite(p: {
    companyId: string;
    companyName: string;
    email: string;
    name: string;
    companyRoleId: string;
    storeIds: string[];
    locationIds?: string[];
    homeLocationId?: string | null;
    invitedBy: string | null;
  }) {
    const email = p.email.trim().toLowerCase();
    const token = this.jwtService.sign({
      // Only an invitation is accepted by the invite steps (invite-token.ts).
      purpose: INVITE_PURPOSE,
      email,
      name: p.name,
      companyId: p.companyId,
      companyRoleId: p.companyRoleId,
      storeIds: p.storeIds,
      locationIds: p.locationIds ?? [],
      homeLocationId: p.homeLocationId ?? null,
      ...(p.invitedBy ? { invitedBy: p.invitedBy } : {}),
    });

    const clientUrl = this.configService.get<string>('CLIENT_URL');
    if (!clientUrl) {
      throw new Error('CLIENT_URL is not configured');
    }

    const inviteLink = `${clientUrl}/invite/${token}`;

    const role = await this.permissionsService.getRoleById(p.companyRoleId);
    const roleLabel = role.displayName ?? role.name;

    await this.invitationService.sendInvitationEmail(
      email,
      p.name,
      p.companyName,
      roleLabel,
      inviteLink,
    );
    return { inviteLink, roleLabel };
  }

  /**
   * Verify invite token and attach user to company + role.
   * - Validates role belongs to company.
   * - Splits name into firstName and lastName.
   * - Creates user if not exists, else updates role + name for existing user.
   */
  async verifyInvite(token: string) {
    let decoded: any;
    try {
      decoded = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired invite token');
    }

    // An invitation, not any other token that carries an email.
    const {
      email,
      name,
      companyId,
      companyRoleId,
      storeIds,
      locationIds,
      homeLocationId,
      invitedBy,
    } = inviteClaimsFrom(decoded);

    // -----------------------------
    // Split name into firstName / lastName
    // -----------------------------
    const nameParts = String(name ?? '')
      .trim()
      .split(/\s+/);
    const firstName = nameParts[0] ?? '';
    const lastName = nameParts.slice(1).join(' ') ?? '';

    // Validate role exists AND belongs to this company
    const [role] = await this.db
      .select({ id: companyRoles.id })
      .from(companyRoles)
      .where(
        and(
          eq(companyRoles.id, companyRoleId),
          eq(companyRoles.companyId, companyId),
        ),
      )
      .execute();

    if (!role) {
      throw new BadRequestException('Invalid role for this company.');
    }

    // -----------------------------
    // Create or update user
    // -----------------------------
    // Nobody knows this password: the invitee chooses theirs on the next
    // step (invite-password-reset). It used to be a fixed 'ChangeMe123!',
    // which signed in as anyone who opened an invite and stopped there.
    const unguessablePassword = await bcrypt.hash(
      randomBytes(32).toString('base64url'),
      10,
    );

    const [existingUser] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, email), eq(users.companyId, companyId)))
      .limit(1)
      .execute();

    let userId: string;

    if (!existingUser) {
      // Only a genuinely new team member counts against the quota — an
      // existing user re-accepting (role/name update, see the else
      // branch below) adds no headcount, so it isn't gated.
      //
      // Deliberately reads the real underlying plan's numbers even while
      // trialing — unlike PlanGuard's "trial gets everything" for feature
      // *access*, quota is about actual resource usage, not which
      // features are unlocked, so a trial doesn't inflate it to Pro's
      // numbers. A trialing company sits on the Free plan row underneath
      // (see CompanySubscriptionsService.startTrial), so this naturally
      // caps at Free's maxTeamMembers during trial too. The demo company
      // has no limit: a prospect can get a login to their demo store.
      const sub = await this.subscriptions.getWithPlan(companyId);
      if (sub?.plan && !(await isDemoCompany(this.db, companyId))) {
        const [{ count: currentCount }] = await this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(and(eq(users.companyId, companyId), eq(users.isActive, true)))
          .execute();

        assertWithinQuota({
          quota: 'maxTeamMembers',
          current: currentCount,
          limit: sub.plan.features.maxTeamMembers,
          currentPlan: sub.plan.name,
          message: `Your ${sub.plan.name} plan is limited to ${sub.plan.features.maxTeamMembers} team members. Upgrade to add more.`,
        });
      }

      const [newUser] = await this.db
        .insert(users)
        .values({
          email,
          password: unguessablePassword,
          companyRoleId,
          companyId,
          firstName,
          lastName,
        })
        .returning({ id: users.id })
        .execute();

      userId = newUser.id;
    } else {
      await this.db
        .update(users)
        .set({ companyRoleId, firstName, lastName })
        .where(
          and(eq(users.id, existingUser.id), eq(users.companyId, companyId)),
        )
        .execute();

      userId = existingUser.id;
    }

    // -----------------------------
    // Grant store access
    // -----------------------------
    if (storeIds.length && invitedBy) {
      await this.userStoreAccessService.grantAccess(
        userId,
        storeIds,
        invitedBy,
      );
    }

    // Locations (and any of their stores not granted above).
    if (locationIds.length && invitedBy) {
      await this.userLocations.assign(
        companyId,
        userId,
        { locationIds, homeLocationId },
        invitedBy,
      );
    }

    return { message: 'Invitation accepted', email };
  }
}
