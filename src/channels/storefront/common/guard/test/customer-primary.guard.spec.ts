import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { CustomerPrimaryGuard } from '../customer-primary.guard';

/**
 * CustomerPrimaryGuard is the storefront tenant boundary. It must reject
 * admin tokens presented on customer routes, and must scope the customer
 * lookup by companyId so a token cannot resolve a customer in another tenant.
 */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

const makeDb = (rows: any[]) => {
  const chain: any = {
    select: jest.fn(() => chain),
    from: jest.fn(() => chain),
    leftJoin: jest.fn(() => chain),
    where: jest.fn(() => chain),
    execute: jest.fn(() => Promise.resolve(rows)),
  };
  return chain;
};

const customerRow = (over: any = {}) => ({
  id: 'cust-1',
  companyId: 'company-a',
  displayName: 'Ada',
  billingEmail: 'ada@acme.test',
  phone: null,
  loginEmail: 'ada@acme.test',
  isVerified: true,
  ...over,
});

describe('CustomerPrimaryGuard', () => {
  let jwtService: { verifyAsync: jest.Mock };
  let configService: { get: jest.Mock };
  let db: any;

  const build = (rows: any[]) => {
    jwtService = { verifyAsync: jest.fn() };
    configService = { get: jest.fn().mockReturnValue('test-secret') };
    db = makeDb(rows);
    return new CustomerPrimaryGuard(
      jwtService as any,
      configService as any,
      db as any,
    );
  };

  const validPayload = {
    sub: 'cust-1',
    email: 'ada@acme.test',
    companyId: 'company-a',
    type: 'customer',
  };

  it('rejects a request with no token', async () => {
    const guard = build([customerRow()]);
    await expect(guard.canActivate(makeCtx({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a non-Bearer scheme', async () => {
    const guard = build([customerRow()]);
    await expect(
      guard.canActivate(makeCtx({ headers: { authorization: 'Basic abc' } })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('attaches the customer on a valid token', async () => {
    const guard = build([customerRow()]);
    jwtService.verifyAsync.mockResolvedValue(validPayload);

    const req: any = { headers: { authorization: 'Bearer good' } };
    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    expect(req.customer).toMatchObject({
      id: 'cust-1',
      companyId: 'company-a',
    });
  });

  describe('token type enforcement', () => {
    it('rejects an admin token presented on a customer route', async () => {
      const guard = build([customerRow()]);
      // An admin token verifies against the same JWT_SECRET but has no
      // type: 'customer' claim — it must not authenticate a storefront request.
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        email: 'owner@acme.test',
        companyId: 'company-a',
      });

      const req: any = { headers: { authorization: 'Bearer admin-token' } };
      await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(req.customer).toBeUndefined();
    });

    it('rejects a token with a non-customer type claim', async () => {
      const guard = build([customerRow()]);
      jwtService.verifyAsync.mockResolvedValue({
        ...validPayload,
        type: 'service',
      });
      await expect(
        guard.canActivate(makeCtx({ headers: { authorization: 'Bearer t' } })),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('tenant scoping', () => {
    it('rejects when no customer matches the id+company pair', async () => {
      // Simulates a token whose companyId does not match the customer's row.
      const guard = build([]);
      jwtService.verifyAsync.mockResolvedValue({
        ...validPayload,
        companyId: 'company-b',
      });

      const req: any = { headers: { authorization: 'Bearer good' } };
      await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(req.customer).toBeUndefined();
    });

    it('scopes the lookup with a where clause rather than fetching unscoped', async () => {
      const guard = build([customerRow()]);
      jwtService.verifyAsync.mockResolvedValue(validPayload);

      await guard.canActivate(
        makeCtx({ headers: { authorization: 'Bearer good' } }),
      );
      expect(db.where).toHaveBeenCalled();
    });
  });

  describe('credential drift', () => {
    it('rejects when the token email no longer matches the login email', async () => {
      const guard = build([customerRow({ loginEmail: 'new@acme.test' })]);
      jwtService.verifyAsync.mockResolvedValue(validPayload);

      await expect(
        guard.canActivate(makeCtx({ headers: { authorization: 'Bearer t' } })),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('compares login email case-insensitively', async () => {
      const guard = build([customerRow({ loginEmail: 'ADA@ACME.TEST' })]);
      jwtService.verifyAsync.mockResolvedValue(validPayload);

      await expect(
        guard.canActivate(makeCtx({ headers: { authorization: 'Bearer t' } })),
      ).resolves.toBe(true);
    });

    it('allows when the customer has no credential row yet', async () => {
      const guard = build([customerRow({ loginEmail: null })]);
      jwtService.verifyAsync.mockResolvedValue(validPayload);

      await expect(
        guard.canActivate(makeCtx({ headers: { authorization: 'Bearer t' } })),
      ).resolves.toBe(true);
    });
  });
});
