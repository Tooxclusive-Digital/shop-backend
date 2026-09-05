import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { companyRoles, users } from 'src/infrastructure/drizzle/schema';
import { PermissionsService } from 'src/domains/iam/permissions/permissions.service';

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
      request['user'] = payload.act
        ? { ...user, impersonatedBy: payload.act as string }
        : user;
    } catch {
      throw new UnauthorizedException();
    }

    return true;
  }

  private extractTokenFromHeader(request: any): string | undefined {
    const headers = request.headers || request.raw?.headers || {};
    const authHeader = headers.authorization || headers.Authorization;

    if (!authHeader) return undefined;

    const [type, token] = authHeader.split(' ');
    return type === 'Bearer' ? token : undefined;
  }

  private async validate(payload: { sub: number; email: string }) {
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
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.email, payload.email)); // Filtering by email as provided in payload

    const user = usersArray[0];

    // Must throw, not return: a returned exception is a truthy object that
    // canActivate would assign to request['user'], authenticating a token
    // whose user no longer exists and leaving request.user.companyId
    // undefined for every tenant-scoped query downstream.
    if (!user) {
      throw new UnauthorizedException('Invalid token or user does not exist');
    }

    const permissionKeys =
      await this.permissionsService.getPermissionKeysForUser(user.roleId);

    return {
      ...user,
      permissions: permissionKeys,
    };
  }
}
