import { UnauthorizedException } from '@nestjs/common';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks that a token signed with JWT_SECRET is a staff login token, and
 * returns the user ID it's for.
 *
 * JWT_SECRET also signs tokens that are NOT logins, and some of them carry
 * an email:
 * - storefront shopper logins (`type: 'customer'`, `sub` = customer ID);
 * - the 2FA step's temporary token (`purpose: '2fa'`);
 * - Google signup tickets (`purpose: 'google-signup'`);
 * - invitations, password resets and unsubscribe links (no `sub`).
 *
 * Staff used to be found by the token's email alone, so any of those
 * passed as a login for whoever had that email. A shopper could sign up on
 * any store with a merchant's email and use the shopper token on the admin
 * API, and the 2FA token skipped the code.
 *
 * A staff token has no `type` or `purpose`, and its `sub` is the user's
 * ID. The user is looked up by that ID, never by email.
 */
export function staffUserIdFrom(payload: unknown): string {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (p.type !== undefined || p.purpose !== undefined) {
    throw new UnauthorizedException('Invalid token');
  }
  if (typeof p.sub !== 'string' || !UUID_RE.test(p.sub)) {
    throw new UnauthorizedException('Invalid token');
  }
  return p.sub;
}
