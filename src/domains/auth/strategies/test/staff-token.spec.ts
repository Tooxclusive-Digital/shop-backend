/// <reference types="jest" />
import { UnauthorizedException } from '@nestjs/common';
import { staffUserIdFrom } from '../staff-token';

const USER_ID = '01a13c20-1d3a-74a5-925e-4931d2fe700a';

describe('staffUserIdFrom', () => {
  it('returns the user ID of a staff login token', () => {
    expect(staffUserIdFrom({ sub: USER_ID, email: 'a@b.c' })).toBe(USER_ID);
  });

  it('accepts an impersonation token (act + gid, no type or purpose)', () => {
    expect(
      staffUserIdFrom({ sub: USER_ID, email: 'a@b.c', act: 'x', gid: 'g' }),
    ).toBe(USER_ID);
  });

  it.each([
    [
      'a storefront shopper login',
      { sub: USER_ID, email: 'a@b.c', type: 'customer' },
    ],
    ["the 2FA step's token", { sub: USER_ID, email: 'a@b.c', purpose: '2fa' }],
    ['a signup ticket', { email: 'a@b.c', purpose: 'google-signup' }],
    [
      'a draft-preview token',
      { storeId: 's', purpose: 'storefront-draft-preview' },
    ],
    ['an email-only token', { email: 'a@b.c' }],
    ['a numeric sub', { sub: 1, email: 'a@b.c' }],
    ['a sub that is not a UUID', { sub: '001234.abc', email: 'a@b.c' }],
    ['nothing', undefined],
  ])('refuses %s', (_label, payload) => {
    expect(() => staffUserIdFrom(payload)).toThrow(UnauthorizedException);
  });
});
