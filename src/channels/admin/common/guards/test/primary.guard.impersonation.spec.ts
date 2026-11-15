import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PrimaryGuard } from '../primary.guard';

/**
 * Impersonation is the one path where a valid, unexpired JWT is not
 * enough: the merchant's consent has to still be live at the moment of
 * the request. These cover the cases where a token is genuine but the
 * grant behind it is not.
 */

const USER_ROW = {
  email: 'owner@acme.test',
  id: '01a13c20-1d3a-74a5-925e-4931d2fe700a',
  role: 'owner',
  last_login: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  companyId: 'company-a',
  roleId: 'role-1',
  isActive: true,
};

const liveGrant = (over: Record<string, unknown> = {}) => ({
  id: 'grant-1',
  requestedBy: 'admin-1',
  consentedAt: new Date(Date.now() - 60_000),
  sessionExpiresAt: new Date(Date.now() + 60 * 60_000),
  revokedAt: null,
  deniedAt: null,
  ...over,
});

/**
 * Two different query shapes hit this mock: the user lookup ends at
 * .where(), the grant lookup continues to .limit().execute(). Keyed on
 * which call it is rather than inspecting the query.
 */
const makeDb = (grantRows: any[]) => {
  let call = 0;
  const chain: any = {
    select: jest.fn(() => {
      call += 1;
      return chain;
    }),
    from: jest.fn(() => chain),
    innerJoin: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    execute: jest.fn(() => Promise.resolve(grantRows)),
    where: jest.fn(() => (call === 1 ? Promise.resolve([USER_ROW]) : chain)),
  };
  return chain;
};

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

const ctxWithToken = () =>
  makeCtx({ headers: { authorization: 'Bearer tok' } });

describe('PrimaryGuard — impersonation', () => {
  const build = (grantRows: any[], payload: Record<string, unknown>) => {
    const jwtService = { verifyAsync: jest.fn().mockResolvedValue(payload) };
    const configService = { get: jest.fn().mockReturnValue('test-secret') };
    const permissionsService = {
      getPermissionKeysForUser: jest.fn().mockResolvedValue(['product:read']),
    };
    return new PrimaryGuard(
      jwtService as any,
      configService as any,
      makeDb(grantRows) as any,
      permissionsService as any,
    );
  };

  const impersonationPayload = {
    sub: '01a13c20-1d3a-74a5-925e-4931d2fe700a',
    email: 'owner@acme.test',
    act: 'admin-1',
    gid: 'grant-1',
  };

  it('attaches impersonatedBy when the grant is live', async () => {
    const guard = build([liveGrant()], impersonationPayload);
    const req: any = { headers: { authorization: 'Bearer tok' } };

    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    expect(req.user.impersonatedBy).toBe('admin-1');
    // The tenant boundary still sees the merchant, not the operator.
    expect(req.user.companyId).toBe('company-a');
    expect(req.user.id).toBe('01a13c20-1d3a-74a5-925e-4931d2fe700a');
  });

  it('rejects once the merchant has revoked, even with a valid token', async () => {
    const guard = build(
      [liveGrant({ revokedAt: new Date() })],
      impersonationPayload,
    );
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects after the 24h session window has passed', async () => {
    const guard = build(
      [liveGrant({ sessionExpiresAt: new Date(Date.now() - 1000) })],
      impersonationPayload,
    );
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects a grant the merchant never approved', async () => {
    const guard = build(
      [liveGrant({ consentedAt: null })],
      impersonationPayload,
    );
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("rejects an operator riding a colleague's grant", async () => {
    const guard = build(
      [liveGrant({ requestedBy: 'admin-2' })],
      impersonationPayload,
    );
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects a token whose grant no longer exists', async () => {
    const guard = build([], impersonationPayload);
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects an act claim with no grant id', async () => {
    const guard = build([liveGrant()], {
      sub: '01a13c20-1d3a-74a5-925e-4931d2fe700a',
      email: 'owner@acme.test',
      act: 'admin-1',
    });
    await expect(guard.canActivate(ctxWithToken())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('leaves a normal token untouched — no grant lookup, no impersonatedBy', async () => {
    const guard = build([], {
      sub: '01a13c20-1d3a-74a5-925e-4931d2fe700a',
      email: 'owner@acme.test',
    });
    const req: any = { headers: { authorization: 'Bearer tok' } };

    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    expect(req.user.impersonatedBy).toBeUndefined();
  });
});
