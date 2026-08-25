import { ExecutionContext, HttpException } from '@nestjs/common';
import { JwtAuthGuard } from '../jwt-auth.guard';

/**
 * JwtAuthGuard wraps PrimaryGuard and layers permission/role checks on top.
 * The 401-vs-403 split is load-bearing: the frontend auto-refreshes on 401,
 * so a permission failure returned as 401 causes a refresh-retry loop.
 */

jest.mock('fs', () => ({ appendFile: jest.fn((_p, _d, cb) => cb?.(null)) }));

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  }) as unknown as ExecutionContext;

const makeReq = (user?: any) => ({
  url: '/admin/products',
  method: 'GET',
  user,
});

const statusOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as HttpException).getStatus();
  }
};

describe('JwtAuthGuard', () => {
  let reflector: { get: jest.Mock };
  let primaryGuard: { canActivate: jest.Mock };

  const build = () => {
    reflector = { get: jest.fn().mockReturnValue([]) };
    primaryGuard = { canActivate: jest.fn().mockResolvedValue(true) };
    return new JwtAuthGuard(reflector as any, primaryGuard as any);
  };

  const withMetadata = (perms: string[] = [], roles: string[] = []) => {
    reflector.get.mockImplementation((key: string) =>
      key === 'permissions' ? perms : key === 'roles' ? roles : [],
    );
  };

  it('allows an authenticated request with no metadata requirements', async () => {
    const guard = build();
    const req = makeReq({ permissions: [], role: 'staff' });
    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
  });

  describe('authentication failures return 401', () => {
    it('returns 401 when the underlying guard throws', async () => {
      const guard = build();
      primaryGuard.canActivate.mockRejectedValue(new Error('bad token'));
      expect(
        await statusOf(guard.canActivate(makeCtx(makeReq(undefined)))),
      ).toBe(401);
    });

    it('returns 401 when no user was attached to the request', async () => {
      const guard = build();
      primaryGuard.canActivate.mockResolvedValue(true);
      expect(
        await statusOf(guard.canActivate(makeCtx(makeReq(undefined)))),
      ).toBe(401);
    });

    it('returns false without throwing when the guard denies without error', async () => {
      const guard = build();
      primaryGuard.canActivate.mockResolvedValue(false);
      await expect(
        guard.canActivate(makeCtx(makeReq({ permissions: [] }))),
      ).resolves.toBe(false);
    });
  });

  describe('permission checks return 403, never 401', () => {
    it('allows when the user holds every required permission', async () => {
      const guard = build();
      withMetadata(['product:read', 'product:write']);
      const req = makeReq({
        permissions: ['product:read', 'product:write', 'order:read'],
      });
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    });

    it('returns 403 when the user holds only some required permissions', async () => {
      const guard = build();
      withMetadata(['product:read', 'product:write']);
      const req = makeReq({ permissions: ['product:read'] });
      expect(await statusOf(guard.canActivate(makeCtx(req)))).toBe(403);
    });

    it('returns 403 — not 401 — for a valid token missing a permission', async () => {
      const guard = build();
      withMetadata(['billing:manage']);
      const req = makeReq({ permissions: ['product:read'] });
      const status = await statusOf(guard.canActivate(makeCtx(req)));
      expect(status).toBe(403);
      expect(status).not.toBe(401);
    });
  });

  describe('role checks', () => {
    it('allows when the user role is in the required list', async () => {
      const guard = build();
      withMetadata([], ['owner', 'admin']);
      const req = makeReq({ permissions: [], role: 'owner' });
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    });

    it('returns 403 when the user role is not in the required list', async () => {
      const guard = build();
      withMetadata([], ['owner']);
      const req = makeReq({ permissions: [], role: 'staff' });
      expect(await statusOf(guard.canActivate(makeCtx(req)))).toBe(403);
    });

    it('returns 403 when the user has no role at all', async () => {
      const guard = build();
      withMetadata([], ['owner']);
      const req = makeReq({ permissions: [], role: null });
      expect(await statusOf(guard.canActivate(makeCtx(req)))).toBe(403);
    });

    it('enforces permissions and roles together', async () => {
      const guard = build();
      withMetadata(['billing:manage'], ['owner']);
      // Right role, wrong permission — permission check runs first.
      const req = makeReq({ permissions: [], role: 'owner' });
      expect(await statusOf(guard.canActivate(makeCtx(req)))).toBe(403);
    });
  });
});
