import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { createPublicKey, type JsonWebKey, type KeyObject } from 'crypto';
import * as jwt from 'jsonwebtoken';

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';

/** Apple rotates its signing keys rarely; an unknown `kid` refetches early. */
const KEYS_TTL_MS = 60 * 60 * 1000;

export type AppleProfile = {
  /** Apple's user ID for SalesCenta: stable, unlike the email. */
  sub: string;
  email: string;
  /** An @privaterelay.appleid.com address ("Hide My Email"). */
  isPrivateEmail: boolean;
};

type AppleJwk = JsonWebKey & { kid: string };

/**
 * Sign in with Apple, server side: checking the ID token the browser got
 * from Apple, exchanging the sign-in code for a refresh token, and
 * revoking that token when an account is deleted.
 *
 * Settings (all four needed, or Apple sign-in reports "not configured"):
 * APPLE_TEAM_ID, APPLE_SERVICES_ID (the web client ID, e.g.
 * com.salescenta.web), APPLE_KEY_ID and APPLE_PRIVATE_KEY (the .p8
 * contents; "\n" escapes are accepted for one-line env values).
 */
@Injectable()
export class AppleAuthService {
  private keys: Map<string, KeyObject> = new Map();
  private keysFetchedAt = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly logger: PinoLogger,
  ) {}

  private settings() {
    const teamId = this.config.get<string>('APPLE_TEAM_ID');
    const clientId = this.config.get<string>('APPLE_SERVICES_ID');
    const keyId = this.config.get<string>('APPLE_KEY_ID');
    const privateKey = this.config
      .get<string>('APPLE_PRIVATE_KEY')
      ?.replace(/\\n/g, '\n');
    if (!teamId || !clientId || !keyId || !privateKey) {
      throw new BadRequestException('Apple sign-in is not configured');
    }
    return { teamId, clientId, keyId, privateKey };
  }

  // ---------------------------------------------------------------------
  // ID token
  // ---------------------------------------------------------------------

  private async fetchKeys(): Promise<void> {
    const res = await fetch(APPLE_KEYS_URL);
    if (!res.ok) throw new Error(`Apple keys: HTTP ${res.status}`);
    const body = (await res.json()) as { keys?: AppleJwk[] };
    const next = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      next.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
    }
    this.keys = next;
    this.keysFetchedAt = Date.now();
  }

  private async keyFor(kid: string): Promise<KeyObject | undefined> {
    const stale = Date.now() - this.keysFetchedAt > KEYS_TTL_MS;
    if (stale || !this.keys.has(kid)) {
      try {
        await this.fetchKeys();
      } catch (err) {
        this.logger.error({ err }, 'Apple sign-in: could not fetch keys');
        throw new UnauthorizedException('Apple sign-in failed');
      }
    }
    return this.keys.get(kid);
  }

  /**
   * Checks the ID token's signature against Apple's published keys, and
   * that it was issued by Apple, for SalesCenta, isn't expired, and
   * carries a verified email. Never trusts anything the browser sends
   * without this.
   */
  async verifyIdToken(idToken: string): Promise<AppleProfile> {
    const { clientId } = this.settings();

    const decoded = jwt.decode(idToken, { complete: true });
    const kid = decoded?.header?.kid;
    if (!kid) throw new UnauthorizedException('Apple sign-in failed');

    const key = await this.keyFor(kid);
    if (!key) throw new UnauthorizedException('Apple sign-in failed');

    let claims: jwt.JwtPayload;
    try {
      claims = jwt.verify(idToken, key, {
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience: clientId,
      }) as jwt.JwtPayload;
    } catch {
      throw new UnauthorizedException('Apple sign-in failed');
    }

    // Apple sends these as booleans or as the strings "true"/"false".
    const truthy = (v: unknown) => v === true || v === 'true';
    const email =
      typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';

    if (!claims.sub || !email || !truthy(claims.email_verified)) {
      throw new UnauthorizedException('Apple sign-in failed');
    }

    return {
      sub: claims.sub,
      email,
      isPrivateEmail:
        truthy(claims.is_private_email) ||
        email.endsWith('@privaterelay.appleid.com'),
    };
  }

  // ---------------------------------------------------------------------
  // Code exchange and revocation
  // ---------------------------------------------------------------------

  /** Apple's client secret: a short-lived JWT signed with our .p8 key. */
  private clientSecret(): { clientId: string; secret: string } {
    const { teamId, clientId, keyId, privateKey } = this.settings();
    const secret = jwt.sign({}, privateKey, {
      algorithm: 'ES256',
      keyid: keyId,
      issuer: teamId,
      subject: clientId,
      audience: APPLE_ISSUER,
      expiresIn: 5 * 60,
    });
    return { clientId, secret };
  }

  /**
   * Swaps the one-time sign-in code for a refresh token, used only to
   * revoke on account deletion. Returns null on any failure: sign-in has
   * already been proven by the ID token, so a failed exchange mustn't stop
   * someone logging in (it's tried again at their next Apple sign-in).
   */
  async exchangeCode(
    code: string,
    redirectUri?: string,
  ): Promise<string | null> {
    try {
      const { clientId, secret } = this.clientSecret();
      const form = new URLSearchParams({
        client_id: clientId,
        client_secret: secret,
        code,
        grant_type: 'authorization_code',
      });
      const uri = redirectUri ?? this.config.get<string>('APPLE_REDIRECT_URI');
      if (uri) form.set('redirect_uri', uri);

      const res = await fetch(APPLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!res.ok) {
        this.logger.warn(
          { status: res.status, body: await res.text().catch(() => '') },
          'Apple sign-in: code exchange refused',
        );
        return null;
      }
      const body = (await res.json()) as { refresh_token?: string };
      return body.refresh_token ?? null;
    } catch (err) {
      this.logger.warn({ err }, 'Apple sign-in: code exchange failed');
      return null;
    }
  }

  /**
   * Revokes a refresh token, as Apple expects when an account is deleted.
   * Never throws: a failed revoke is logged and must not block deletion.
   */
  async revoke(refreshToken: string): Promise<boolean> {
    try {
      const { clientId, secret } = this.clientSecret();
      const res = await fetch(APPLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: secret,
          token: refreshToken,
          token_type_hint: 'refresh_token',
        }).toString(),
      });
      if (!res.ok) {
        this.logger.warn(
          { status: res.status },
          'Apple sign-in: token revoke refused',
        );
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn({ err }, 'Apple sign-in: token revoke failed');
      return false;
    }
  }
}
