import { UnauthorizedException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { PrimaryGuard } from '../primary.guard';

/**
 * PrimaryGuard is the root of admin authentication: it verifies the access
 * token and hydrates request.user (including companyId) from the DB. Every
 * admin tenant boundary downstream trusts what this guard attaches.
 */

const USER_ID = '01a13c20-1d3a-74a5-925e-4931d2fe700a';
const GHOST_ID = '01a13c20-0000-7000-8000-000000000999';

type Row = {
  email: string;
  id: string;
  role: string | null;
  last_login: Date | null;
  firstName: string | null;
  lastName: string | null;
  companyId: string;
  roleId: string;
  isActive: boolean;
};

const makeRow = (over: Partial<Row> = {}): Row => ({
  email: 'owner@acme.test',
  id: USER_ID,
  role: 'owner',
  last_login: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  companyId: 'company-a',
  roleId: 'role-1',
  isActive: true,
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
        sub: USER_ID,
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
        sub: USER_ID,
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
        sub: USER_ID,
        email: 'owner@acme.test',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);

      expect(req.user).toMatchObject({
        id: USER_ID,
        companyId: 'company-a',
        role: 'owner',
        permissions: ['product:read'],
      });
    });

    it('resolves permissions for the user roleId', async () => {
      const guard = build([makeRow({ roleId: 'role-staff' })]);
      jwtService.verifyAsync.mockResolvedValue({
        sub: USER_ID,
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
        sub: GHOST_ID,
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
        sub: GHOST_ID,
        email: 'ghost@nowhere.test',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await guard.canActivate(makeCtx(req)).catch(() => undefined);

      expect(req.user).not.toBeInstanceOf(Error);
      expect(req.user?.companyId).toBeUndefined();
    });
  });

  /**
   * JWT_SECRET also signs storefront shopper logins, the 2FA step's token,
   * signup tickets and email links, several carrying an email. Staff used
   * to be found by that email, so each passed as a staff login: a shopper
   * who signed up on any store with a merchant's email could use the admin
   * API as them. Staff tokens are now `sub` = user ID, with no type or
   * purpose.
   */
  describe('only staff login tokens', () => {
    const attempt = async (
      payload: Record<string, unknown>,
      rows = [makeRow()],
    ) => {
      const guard = build(rows);
      jwtService.verifyAsync.mockResolvedValue(payload);
      const req: any = { headers: { authorization: 'Bearer t' } };
      await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(req.user).toBeUndefined();
    };

    it('rejects a storefront shopper token carrying a staff email', () =>
      attempt({
        sub: '01a1de8d-834a-789c-ad02-379164de3165',
        email: 'owner@acme.test',
        companyId: 'company-a',
        type: 'customer',
      }));

    it("rejects the 2FA step's token, so the code can't be skipped", () =>
      attempt({ sub: USER_ID, email: 'owner@acme.test', purpose: '2fa' }));

    it('rejects a signup ticket', () =>
      attempt({ email: 'owner@acme.test', purpose: 'google-signup' }));

    it('rejects an email-only token (invitation, reset, unsubscribe link)', () =>
      attempt({ email: 'owner@acme.test', companyId: 'company-a' }));

    it('rejects a sub that is not a user ID', () =>
      attempt({ sub: '001234.apple-sub', email: 'owner@acme.test' }));

    it("rejects a removed teammate's token straight away", () =>
      attempt({ sub: USER_ID, email: 'owner@acme.test' }, [
        makeRow({ isActive: false }),
      ]));

    it('does not hand isActive on to request.user', async () => {
      const guard = build([makeRow()]);
      jwtService.verifyAsync.mockResolvedValue({ sub: USER_ID, email: 'x' });
      const req: any = { headers: { authorization: 'Bearer t' } };
      await guard.canActivate(makeCtx(req));
      expect(req.user).not.toHaveProperty('isActive');
    });
  });
});
