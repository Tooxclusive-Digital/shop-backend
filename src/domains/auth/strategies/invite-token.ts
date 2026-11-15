import { BadRequestException } from '@nestjs/common';

/** Marks a token as an invitation (see InvitationsService.inviteUser). */
export const INVITE_PURPOSE = 'invite';

export type InviteClaims = {
  email: string;
  name: string;
  companyId: string;
  companyRoleId: string;
  storeIds: string[];
  locationIds: string[];
  homeLocationId: string | null;
  invitedBy: string | null;
};

/**
 * Checks that a verified JWT is an invitation, and returns what it grants.
 *
 * JWT_SECRET signs more than invitations, and several of those tokens carry
 * an email: storefront shopper logins (`type: 'customer'`), the 2FA step
 * (`purpose: '2fa'`), Google and Apple signup tickets. Accepting the email
 * from any of them let a shopper token (registered on any storefront with a
 * merchant's email) set that merchant's staff password through the invite
 * step. Only an invitation passes here:
 * - new invitations say `purpose: 'invite'`;
 * - ones sent before that have no `type` or `purpose`, and carry the
 *   company and role the invitation grants, which no other token does.
 */
export function inviteClaimsFrom(payload: unknown): InviteClaims {
  const p = (payload ?? {}) as Record<string, unknown>;
  const purposeOk =
    p.purpose === INVITE_PURPOSE ||
    (p.purpose === undefined && p.type === undefined);
  const email = typeof p.email === 'string' ? p.email.trim().toLowerCase() : '';
  const companyId = typeof p.companyId === 'string' ? p.companyId : '';
  const companyRoleId =
    typeof p.companyRoleId === 'string' ? p.companyRoleId : '';

  if (
    !purposeOk ||
    p.type !== undefined ||
    !email ||
    !companyId ||
    !companyRoleId
  ) {
    throw new BadRequestException('Invalid or expired invitation.');
  }

  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

  return {
    email,
    name: typeof p.name === 'string' ? p.name : '',
    companyId,
    companyRoleId,
    storeIds: strings(p.storeIds),
    locationIds: strings(p.locationIds),
    homeLocationId:
      typeof p.homeLocationId === 'string' ? p.homeLocationId : null,
    invitedBy: typeof p.invitedBy === 'string' ? p.invitedBy : null,
  };
}
