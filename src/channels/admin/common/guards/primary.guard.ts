import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  companyRoles,
  supportAccessGrants,
  users,
} from 'src/infrastructure/drizzle/schema';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';
import { staffUserIdFrom } from 'src/domains/auth/strategies/staff-token';

@Injectable()
export class PrimaryGuard implements CanActivate {
  constructor(
    private jwtService: JwtService,
    private configService: ConfigService,
    @Inject(DRIZZLE) private readonly db: db,
    private readonly permissionsService: PermissionsService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);
    if (!token) throw new UnauthorizedException();

    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      const user = await this.validate(payload);

      // `act` is set only on an impersonation token, minted after a
      // merchant has consented (see support access grants). Carried
      // through to request.user so the audit interceptor can record who
      // actually performed each action, while every downstream
      // tenant-scoped query still sees the merchant.
      if (payload.act) {
        // The token proves a grant existed when it was minted; this
        // proves the grant is still live NOW. Without the re-check, a
        // merchant who revokes mid-session would stay exposed until the
        // token expired — the revoke button would be theatre.
        await this.assertGrantStillLive(payload.gid, payload.act);

        request['user'] = { ...user, impersonatedBy: payload.act as string };
      } else {
        request['user'] = user;
      }
    } catch (err) {
      // A dead grant is not an expired token: re-authenticating would not
      // help, and the admin client retries on 401, so a 401 here would
      // loop. Let it through as the 403 it was thrown as.
      if (err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException();
    }

    return true;
  }

  /**
   * Is the grant behind an impersonation token still usable?
   *
   * Checked on every request rather than only at mint time. The token is
   * short-lived, but "short" is still long enough for a merchant to hit
   * revoke and expect it to mean something.
   */
  private async assertGrantStillLive(
    grantId: string,
    actingAdminUserId: string,
  ) {
    if (!grantId) {
      throw new ForbiddenException('Impersonation token is missing its grant.');
    }

    const [grant] = await this.db
      .select({
        id: supportAccessGrants.id,
        requestedBy: supportAccessGrants.requestedByAdminUserId,
        consentedAt: supportAccessGrants.consentedAt,
        sessionExpiresAt: supportAccessGrants.sessionExpiresAt,
        revokedAt: supportAccessGrants.revokedAt,
        deniedAt: supportAccessGrants.deniedAt,
      })
      .from(supportAccessGrants)
      .where(eq(supportAccessGrants.id, grantId))
      .limit(1)
      .execute();

    const live =
      grant &&
      !grant.revokedAt &&
      !grant.deniedAt &&
      grant.consentedAt &&
      grant.sessionExpiresAt &&
      grant.sessionExpiresAt > new Date() &&
      grant.requestedBy === actingAdminUserId;

    if (!live) {
      throw new ForbiddenException('This support session is no longer active.');
    }
  }

  private extractTokenFromHeader(request: any): string | undefined {
    const headers = request.headers || request.raw?.headers || {};
    const authHeader = headers.authorization || headers.Authorization;

    if (!authHeader) return undefined;

    const [type, token] = authHeader.split(' ');
    return type === 'Bearer' ? token : undefined;
  }

  private async validate(payload: unknown) {
    // Staff tokens only, found by user ID: see staff-token.ts.
    const userId = staffUserIdFrom(payload);

    const usersArray = await this.db
      .select({
        email: users.email,
        id: users.id,
        role: companyRoles.name,
        last_login: users.lastLogin,
        firstName: users.firstName,
        lastName: users.lastName,
        companyId: users.companyId,
        roleId: companyRoles.id,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.id, userId));

    const user = usersArray[0];

    // Must throw, not return: a returned exception is a truthy object that
    // canActivate would assign to request['user'], authenticating a token
    // whose user no longer exists and leaving request.user.companyId
    // undefined for every tenant-scoped query downstream.
    if (!user) {
      throw new UnauthorizedException('Invalid token or user does not exist');
    }

    // A removed teammate's tokens stop working at once, not at expiry.
    if (!user.isActive) {
      throw new UnauthorizedException('This account has been removed');
    }

    const permissionKeys =
      await this.permissionsService.getPermissionKeysForUser(user.roleId);

    const { isActive: _isActive, ...rest } = user;
    return {
      ...rest,
      permissions: permissionKeys,
    };
  }
}
