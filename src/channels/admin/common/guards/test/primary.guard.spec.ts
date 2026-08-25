import { UnauthorizedException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { PrimaryGuard } from '../primary.guard';

/**
 * PrimaryGuard is the root of admin authentication: it verifies the access
 * token and hydrates request.user (including companyId) from the DB. Every
 * admin tenant boundary downstream trusts what this guard attaches.
 */

type Row = {
  email: string;
  id: number;
  role: string | null;
  last_login: Date | null;
  firstName: string | null;
  lastName: string | null;
  companyId: string;
  roleId: string;
};

const makeRow = (over: Partial<Row> = {}): Row => ({
  email: 'owner@acme.test',
  id: 1,
  role: 'owner',
  last_login: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  companyId: 'company-a',
  roleId: 'role-1',
  ...over,
});

/** Minimal thenable stand-in for the Drizzle select chain. */
const makeDb = (rows: Row[]) => {
  const chain: any = {
    select: jest.fn(() => chain),
    from: jest.fn(() => chain),
    innerJoin: jest.fn(() => chain),
    where: jest.fn(() => Promise.resolve(rows)),
  };
  return chain;
};

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

describe('PrimaryGuard', () => {
  let jwtService: { verifyAsync: jest.Mock };
  let configService: { get: jest.Mock };
  let permissionsService: { getPermissionKeysForUser: jest.Mock };

  const build = (rows: Row[]) => {
    jwtService = { verifyAsync: jest.fn() };
    configService = { get: jest.fn().mockReturnValue('test-secret') };
    permissionsService = {
      getPermissionKeysForUser: jest.fn().mockResolvedValue(['product:read']),
    };
    return new PrimaryGuard(
      jwtService as any,
      configService as any,
      makeDb(rows) as any,
      permissionsService as any,
    );
  };

  describe('token extraction', () => {
    it('rejects a request with no authorization header', async () => {
      const guard = build([makeRow()]);
      await expect(guard.canActivate(makeCtx({ headers: {} }))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(jwtService.verifyAsync).not.toHaveBeenCalled();
    });

    it('rejects a non-Bearer scheme even when a token is present', async () => {
      const guard = build([makeRow()]);
      await expect(
        guard.canActivate(
          makeCtx({ headers: { authorization: 'Refresh some-token' } }),
        ),
      ).rejects.toThrow(UnauthorizedException);
      expect(jwtService.verifyAsync).not.toHaveBeenCalled();
    });

    it('reads the token from request.raw.headers (Fastify shape)', async () => {
      const guard = build([makeRow()]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'owner@acme.test',
      });

      const req: any = { raw: { headers: { authorization: 'Bearer good' } } };
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
      expect(jwtService.verifyAsync).toHaveBeenCalledWith('good', {
        secret: 'test-secret',
      });
    });
  });

  describe('token verification', () => {
    it('rejects when the signature is invalid', async () => {
      const guard = build([makeRow()]);
      jwtService.verifyAsync.mockRejectedValue(new Error('invalid signature'));

      await expect(
        guard.canActivate(
          makeCtx({ headers: { authorization: 'Bearer bad' } }),
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('verifies against JWT_SECRET, not another secret', async () => {
      const guard = build([makeRow()]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'owner@acme.test',
      });

      await guard.canActivate(
        makeCtx({ headers: { authorization: 'Bearer good' } }),
      );
      expect(configService.get).toHaveBeenCalledWith('JWT_SECRET');
    });
  });

  describe('user hydration', () => {
    it('attaches the user with companyId and resolved permissions', async () => {
      const guard = build([makeRow({ companyId: 'company-a' })]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'owner@acme.test',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);

      expect(req.user).toMatchObject({
        id: 1,
        companyId: 'company-a',
        role: 'owner',
        permissions: ['product:read'],
      });
    });

    it('resolves permissions for the user roleId', async () => {
      const guard = build([makeRow({ roleId: 'role-staff' })]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: 1,
        email: 'owner@acme.test',
      });

      await guard.canActivate(
        makeCtx({ headers: { authorization: 'Bearer good' } }),
      );
      expect(permissionsService.getPermissionKeysForUser).toHaveBeenCalledWith(
        'role-staff',
      );
    });

    /**
     * REGRESSION: validate() *returns* (rather than throws) an
     * UnauthorizedException when no user row matches. A returned exception is
     * a truthy value, so it is assigned to request.user and canActivate
     * returns true — authenticating a request whose user does not exist, with
     * an Error object standing in for the user. Downstream code then reads
     * request.user.companyId as undefined.
     */
    it('denies access when the token references a user that does not exist', async () => {
      const guard = build([]); // no matching row
      jwtService.verifyAsync.mockResolvedValue({
        sub: 999,
        email: 'ghost@nowhere.test',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('never attaches an Error object as request.user', async () => {
      const guard = build([]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: 999,
        email: 'ghost@nowhere.test',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await guard.canActivate(makeCtx(req)).catch(() => undefined);

      expect(req.user).not.toBeInstanceOf(Error);
      expect(req.user?.companyId).toBeUndefined();
    });
  });
});
