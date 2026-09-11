import { of } from 'rxjs';
import { AuditInterceptor } from '../audit.interceptor';

/**
 * Logging is opt-in per route (@Audit), with one exception: an impersonated
 * session records every mutation, because full CRUD by a third party is only
 * defensible with a complete record.
 *
 * Recording everything by default was tried and reverted — the derived entry
 * is far thinner than what a service writes, and filling the log with the
 * weaker form made it harder to read. Coverage comes from services calling
 * logAction, method by method.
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

  it('stays out of a route that never opted in', async () => {
    await run({
      method: 'PATCH',
      user: { id: 'u1' },
      routeOptions: { url: '/catalog/products/:id' },
      headers: {},
    });

    expect(logAction).not.toHaveBeenCalled();
  });

  it('names a trailing action segment rather than the generic verb', async () => {
    // Only reached on an impersonated request now, but the derived wording
    // still matters there: "/taxes/:taxId/default" is setting something,
    // not a plain update.
    await run({
      method: 'POST',
      user: { id: 'u1', impersonatedBy: 'support-7' },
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

  it('records every mutation while support is impersonating', async () => {
    await run({
      method: 'POST',
      user: { id: 'u1', impersonatedBy: 'support-7' },
      routeOptions: { url: '/customers' },
      headers: {},
    });

    expect(logAction).toHaveBeenCalledTimes(1);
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
