import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';

/**
 * Guards the platform channel — endpoints that act for the PLATFORM operator,
 * above any single tenant (publishing platform posts, sending announcements
 * to every merchant).
 *
 * Deliberately not ApiKeyGuard: that resolves a key to a companyId and scopes
 * the request to one tenant, which is the opposite of what these endpoints
 * do. There is no tenant here to scope to.
 *
 * The caller is a trusted first-party server (landing-app), never a browser,
 * so a shared secret is enough — but it MUST stay server-side there. Anything
 * that reaches the client can send platform-wide pushes.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('PLATFORM_INTERNAL_KEY');

    // Fail closed. An unset secret must never mean "allow everyone" — that
    // would silently open platform-wide writes if the env var is missed on a
    // deploy.
    if (!expected) {
      throw new UnauthorizedException('Platform access is not configured');
    }

    const req = context.switchToHttp().getRequest();
    const provided = req.headers['x-internal-key'];

    if (typeof provided !== 'string' || provided.length === 0) {
      throw new UnauthorizedException('Missing platform key');
    }

    if (!this.safeEqual(provided, expected)) {
      throw new UnauthorizedException('Invalid platform key');
    }

    return true;
  }

  /**
   * Constant-time compare so a wrong key can't be recovered byte-by-byte from
   * response timings. Lengths are compared first because timingSafeEqual
   * throws on a length mismatch — that leak is only the secret's length.
   */
  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  }
}
