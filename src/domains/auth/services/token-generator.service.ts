import { Injectable, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

@Injectable()
export class TokenGeneratorService {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {}

  private mustGetString(key: string) {
    const v = this.configService.get<string>(key);
    if (!v) throw new BadRequestException(`${key} is missing`);
    return v;
  }

  private getNumberOrDefault(key: string, def: number) {
    const v = this.configService.get<number>(key);
    return Number.isFinite(v as number) ? Number(v) : def;
  }

  /**
   * A staff login: an access and a refresh token for the user, signed as
   * { sub: user ID, email }. Takes the user (or anything with its id), not
   * claims: a token without a sub is refused everywhere (staffUserIdFrom).
   */
  async generateToken(user: { id: string; email: string }) {
    if (!user?.id) {
      throw new Error('generateToken needs the user, with its id');
    }
    const payload = { sub: user.id, email: user.email };

    const accessSecret = this.mustGetString('JWT_SECRET');
    const refreshSecret = this.mustGetString('JWT_REFRESH_SECRET');

    const accessExpSeconds = this.getNumberOrDefault(
      'JWT_EXPIRATION',
      4 * 60 * 60,
    ); // default 4 hours
    const refreshExpSeconds = this.getNumberOrDefault(
      'JWT_REFRESH_EXPIRATION',
      60 * 60 * 24 * 7,
    );

    const accessToken = this.jwtService.sign(payload, {
      secret: accessSecret,
      expiresIn: accessExpSeconds, // ✅ number (seconds)
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: refreshSecret,
      expiresIn: refreshExpSeconds, // ✅ number (seconds)
    });

    return { accessToken, refreshToken };
  }

  /**
   * A token that acts as the merchant, marked with who is really driving.
   *
   * Access-only: no refresh token is issued, and the refresh endpoint
   * rejects a token carrying `act`. Without that, support could exchange
   * a bounded 7-day grant for a clean 4-hour token with no `act` claim
   * — turning attributed, time-boxed access into unattributed access
   * that renews indefinitely.
   *
   * Short expiry regardless of the grant's remaining window: the token is
   * the thing that leaks, the grant is the thing that authorises. A stale
   * token dies quickly; support's client asks for another while the grant
   * is still live.
   */
  async generateImpersonationToken(params: {
    merchant: { id: string; email: string };
    actingAdminUserId: string;
    grantId: string;
  }) {
    const payload = {
      sub: params.merchant.id,
      email: params.merchant.email,
      act: params.actingAdminUserId,
      gid: params.grantId,
    };

    return this.jwtService.sign(payload, {
      secret: this.mustGetString('JWT_SECRET'),
      expiresIn: 30 * 60,
    });
  }

  /**
   * The 2FA step's token: proves the password was right, and nothing more.
   * `purpose` keeps it from passing as a login (staff-token.ts); only
   * verifyCode accepts it.
   */
  async generateTempToken(user: any) {
    const payload = { sub: user.id, email: user.email, purpose: '2fa' };
    const secret = this.mustGetString('JWT_SECRET');

    return this.jwtService.sign(payload, {
      secret,
      expiresIn: '60m',
    });
  }
}
