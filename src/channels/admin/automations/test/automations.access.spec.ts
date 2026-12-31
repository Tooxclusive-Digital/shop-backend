import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DefaultRolePermissions } from 'src/domains/iam/permissions/roles';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AutomationsController } from '../automations.controller';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  appendFile: jest.fn((_p, _d, cb) => cb?.(null)),
}));

/**
 * Automations message customers and close deals for the whole shop, so
 * only owners and managers get in. An accountant holds every permission a
 * manager does: a permission check would let them through.
 */
describe('Automations: who gets in', () => {
  const guard = new JwtAuthGuard(
    new Reflector() as any,
    { canActivate: async () => true } as any,
  );
  const routes = Object.getOwnPropertyNames(
    AutomationsController.prototype,
  ).filter((name) => name !== 'constructor');

  const enter = async (role: string, route: string) => {
    const permissions = [...((DefaultRolePermissions as any)[role] ?? [])];
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          url: '/automations',
          method: 'GET',
          user: { id: 'u', companyId: 'c', role, permissions },
        }),
      }),
      getHandler: () => (AutomationsController.prototype as any)[route],
      getClass: () => AutomationsController,
    } as unknown as ExecutionContext;
    try {
      return await guard.canActivate(context);
    } catch (e) {
      return (e as HttpException).getStatus();
    }
  };

  it.each(['owner', 'manager'])('lets a %s into every route', async (role) => {
    for (const route of routes) expect(await enter(role, route)).toBe(true);
  });

  it.each(
    Object.keys(DefaultRolePermissions).filter(
      (role) => !['owner', 'manager'].includes(role),
    ),
  )('turns a %s away from every route', async (role) => {
    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) expect(await enter(role, route)).toBe(403);
  });
});
