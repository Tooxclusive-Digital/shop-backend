import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, ExtractJwt } from 'passport-jwt';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { companyRoles, users } from 'src/infrastructure/drizzle/schema';
import { staffUserIdFrom } from './staff-token';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private readonly config: ConfigService,
    @Inject(DRIZZLE) private readonly db: db,
  ) {
    const secret = config.get<string>('JWT_SECRET');
    super({
      // Bearer header only. A token read from a cookie would be sent by the
      // browser on its own, and CORS lets merchants' store domains call
      // the API, so any of them could act as a signed-in admin.
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: unknown) {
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
        company_id: users.companyId,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.id, userId));

    const user = usersArray[0];

    if (!user) {
      throw new UnauthorizedException('Invalid token or user does not exist');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('This account has been removed');
    }

    return user;
  }
}
