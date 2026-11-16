/// <reference types="jest" />
import {
  sameSecret,
  signTurnContext,
  verifyTurnContext,
} from '../turn-context';

const ctx = {
  companyId: 'c1',
  storeId: 's1',
  userId: 'u1',
  channel: 'web' as const,
  permissions: ['orders.read'],
};

describe('turn context', () => {
  it('round-trips what the backend signed', () => {
    const token = signTurnContext(ctx, 'key');
    expect(verifyTurnContext(token, 'key')).toMatchObject(ctx);
  });

  it('refuses a context signed with another key', () => {
    expect(verifyTurnContext(signTurnContext(ctx, 'other'), 'key')).toBeNull();
  });

  it('refuses one whose company or permissions were changed', () => {
    const token = signTurnContext(ctx, 'key');
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
        companyId: 'someone-else',
        permissions: ['*'],
      }),
    ).toString('base64url');
    expect(verifyTurnContext(`${forged}.${signature}`, 'key')).toBeNull();
  });

  it('refuses an expired one, and nonsense', () => {
    const old = signTurnContext(ctx, 'key', Date.now() - 10 * 60_000);
    expect(verifyTurnContext(old, 'key')).toBeNull();
    expect(verifyTurnContext('not-a-token', 'key')).toBeNull();
    expect(verifyTurnContext(undefined, 'key')).toBeNull();
  });

  it('compares secrets of any length in constant time', () => {
    expect(sameSecret('a', 'a longer secret')).toBe(false);
    expect(sameSecret('same', 'same')).toBe(true);
  });
});
