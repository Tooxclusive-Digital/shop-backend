import { BadRequestException } from '@nestjs/common';
import { INVITE_PURPOSE, inviteClaimsFrom } from '../invite-token';

const invite = {
  email: 'Ada@Example.com',
  name: 'Ada Okafor',
  companyId: 'c1',
  companyRoleId: 'r1',
  storeIds: ['s1'],
  locationIds: [],
  homeLocationId: null,
  invitedBy: 'u1',
};

describe('inviteClaimsFrom', () => {
  it('accepts an invitation', () => {
    const claims = inviteClaimsFrom({ ...invite, purpose: INVITE_PURPOSE });
    expect(claims).toMatchObject({
      email: 'ada@example.com',
      name: 'Ada Okafor',
      companyId: 'c1',
      companyRoleId: 'r1',
      storeIds: ['s1'],
      invitedBy: 'u1',
    });
  });

  it('accepts an invitation sent before invitations had a purpose', () => {
    expect(inviteClaimsFrom(invite).companyId).toBe('c1');
  });

  it.each([
    [
      'a storefront shopper token',
      {
        sub: 'cust1',
        email: 'owner@shop.com',
        companyId: 'c1',
        type: 'customer',
      },
    ],
    ['a shopper token dressed with a role', { ...invite, type: 'customer' }],
    ['the 2FA step', { sub: 'u1', email: 'owner@shop.com', purpose: '2fa' }],
    [
      'a Google signup ticket',
      { email: 'owner@shop.com', purpose: 'google-signup' },
    ],
    [
      'an Apple signup ticket',
      { sub: 'a1', email: 'owner@shop.com', purpose: 'apple-signup' },
    ],
    ['a staff login', { sub: 'u1', email: 'owner@shop.com' }],
    ['another purpose with invite fields', { ...invite, purpose: '2fa' }],
    ['an invitation without its company', { ...invite, companyId: undefined }],
    ['an invitation without its role', { ...invite, companyRoleId: '' }],
    ['nothing', undefined],
  ])('refuses %s', (_, payload) => {
    expect(() => inviteClaimsFrom(payload)).toThrow(BadRequestException);
  });
});
