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
      // Plain English, not "PATCH /catalog/products/:id" — the log is read
      // by owners, not developers.
      action: 'Updated',
      entity: 'Products',
    });
  });

  it('names a trailing action segment rather than the generic verb', async () => {
    // "/taxes/:taxId/default" is setting something, not a plain update.
    await run({
      method: 'POST',
      user: { id: 'u1' },
      routeOptions: { url: '/taxes/:taxId/default' },
      headers: {},
    });

    expect(logAction.mock.calls[0][0]).toMatchObject({
      action: 'Set default',
      entity: 'Default',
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

  it('stays quiet when a service already logged the change', async () => {
    // The comparison that prompted this: a service row reads "update / tax /
    // Set default tax" with the changed fields attached, and the
    // interceptor's reads "POST /api/taxes/:taxId/default". Two rows for one
    // change, the second worse than the first.
    const { markAuditHandled } =
      await import('src/infrastructure/audit/audit-context');

    const reflector = { get: () => undefined } as never;
    const interceptor = new AuditInterceptor(auditService, reflector);
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          user: { id: 'u1' },
          routeOptions: { url: '/taxes/:taxId/default' },
          headers: {},
        }),
      }),
      getHandler: () => () => undefined,
    } as never;

    await new Promise<void>((resolve) => {
      interceptor
        .intercept(context, {
          // Stands in for the service logging mid-request.
          handle: () => {
            markAuditHandled();
            return of('ok');
          },
        } as never)
        .subscribe({ complete: () => resolve() });
    });

    expect(logAction).not.toHaveBeenCalled();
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
