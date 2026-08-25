import { ExecutionContext, HttpException } from '@nestjs/common';
import { CustomerJwtGuard } from '../customer-jwt.guard';

/** CustomerJwtGuard wraps CustomerPrimaryGuard and asserts a customer is attached. */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  }) as unknown as ExecutionContext;

const statusOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as HttpException).getStatus();
  }
};

describe('CustomerJwtGuard', () => {
  let reflector: { get: jest.Mock };
  let primary: { canActivate: jest.Mock };

  const build = () => {
    reflector = { get: jest.fn().mockReturnValue([]) };
    primary = { canActivate: jest.fn().mockResolvedValue(true) };
    return new CustomerJwtGuard(reflector as any, primary as any);
  };

  it('allows a request with an authenticated customer', async () => {
    const guard = build();
    const req: any = { customer: { id: 'cust-1', companyId: 'company-a' } };
    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
  });

  it('returns 401 when the underlying guard throws', async () => {
    const guard = build();
    primary.canActivate.mockRejectedValue(new Error('bad token'));
    expect(await statusOf(guard.canActivate(makeCtx({})))).toBe(401);
  });

  it('returns 401 when no customer was attached', async () => {
    const guard = build();
    primary.canActivate.mockResolvedValue(true);
    expect(await statusOf(guard.canActivate(makeCtx({})))).toBe(401);
  });

  it('returns false without throwing when the guard denies without error', async () => {
    const guard = build();
    primary.canActivate.mockResolvedValue(false);
    await expect(
      guard.canActivate(makeCtx({ customer: { id: 'c' } })),
    ).resolves.toBe(false);
  });

  it('preserves the customer tenant context set upstream', async () => {
    const guard = build();
    const req: any = { customer: { id: 'cust-1', companyId: 'company-b' } };
    await guard.canActivate(makeCtx(req));
    expect(req.customer.companyId).toBe('company-b');
  });
});
