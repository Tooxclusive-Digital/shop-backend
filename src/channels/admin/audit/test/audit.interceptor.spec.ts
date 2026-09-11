import { of } from 'rxjs';
import { AuditInterceptor } from '../audit.interceptor';

/**
 * The owner's requirement is "see who changed or added what at all times",
 * which opting in per route cannot deliver — 11 of 286 admin write routes
 * carried @Audit, and the next one added would have been forgotten too.
 * These pin the default-on behaviour that replaced it.
 */
describe('AuditInterceptor', () => {
  const logAction = jest.fn();
  const auditService = { logAction } as never;

  function run(
    req: Record<string, unknown>,
    declared?: { action: string; entity: string },
  ) {
    const reflector = { get: () => declared } as never;
    const interceptor = new AuditInterceptor(auditService, reflector);

    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => () => undefined,
    } as never;

    return new Promise<void>((resolve) => {
      interceptor
        .intercept(context, { handle: () => of('ok') } as never)
        .subscribe({ complete: () => resolve() });
    });
  }

  beforeEach(() => jest.clearAllMocks());

  it('logs a mutation on a route that never opted in', async () => {
    await run({
      method: 'PATCH',
      user: { id: 'u1' },
      routeOptions: { url: '/catalog/products/:id' },
      headers: {},
    });

    expect(logAction).toHaveBeenCalledTimes(1);
    expect(logAction.mock.calls[0][0]).toMatchObject({
      userId: 'u1',
      action: 'PATCH /catalog/products/:id',
      // Derived from the route so entries stay scannable rather than all
      // landing in one bucket.
      entity: 'Products',
    });
  });

  it('ignores reads', async () => {
    await run({
      method: 'GET',
      user: { id: 'u1' },
      routeOptions: { url: '/catalog/products' },
      headers: {},
    });

    expect(logAction).not.toHaveBeenCalled();
  });

  it('skips an undecorated mutation with no authenticated user', async () => {
    // A row with a null actor pads the trail without answering "who",
    // which is the only question the log exists to answer.
    await run({
      method: 'POST',
      routeOptions: { url: '/webhooks/something' },
      headers: {},
    });

    expect(logAction).not.toHaveBeenCalled();
  });

  it('still honours @Audit, which names the action better than the fallback', async () => {
    await run(
      {
        method: 'POST',
        user: { id: 'u1' },
        routeOptions: { url: '/catalog/products' },
        headers: {},
      },
      { action: 'PRODUCT_CREATED', entity: 'Product' },
    );

    expect(logAction.mock.calls[0][0]).toMatchObject({
      action: 'PRODUCT_CREATED',
      entity: 'Product',
    });
  });

  it('records who was impersonating, when someone was', async () => {
    await run({
      method: 'DELETE',
      user: { id: 'u1', impersonatedBy: 'support-7' },
      routeOptions: { url: '/customers/:id' },
      headers: {},
    });

    expect(logAction.mock.calls[0][0]).toMatchObject({
      actingAdminUserId: 'support-7',
    });
  });
});
