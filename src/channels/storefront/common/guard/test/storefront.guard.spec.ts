import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { StorefrontGuard } from '../storefront.guard';

/**
 * StorefrontGuard resolves the tenant from the request host — it is the
 * source of truth for req.companyId on every public storefront route.
 * A wrong resolution here serves one merchant's storefront under another's
 * domain, so host normalisation and header precedence are security-relevant.
 */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

const resolved = (over: any = {}) => ({
  storeId: 'store-1',
  companyId: 'company-a',
  domain: 'shop.test',
  isPrimary: true,
  ...over,
});

describe('StorefrontGuard', () => {
  let storesService: { resolveStoreByHost: jest.Mock };

  const build = () => {
    storesService = { resolveStoreByHost: jest.fn() };
    return new StorefrontGuard(storesService as any);
  };

  it('attaches tenant context resolved from the host', async () => {
    const guard = build();
    storesService.resolveStoreByHost.mockResolvedValue(resolved());

    const req: any = { headers: { host: 'shop.test' } };
    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    expect(req.companyId).toBe('company-a');
    expect(req.storeId).toBe('store-1');
    expect(req.storeDomain).toBe('shop.test');
    expect(req.isPrimaryDomain).toBe(true);
  });

  it('rejects a request with no host header', async () => {
    const guard = build();
    await expect(guard.canActivate(makeCtx({ headers: {} }))).rejects.toThrow(
      BadRequestException,
    );
    expect(storesService.resolveStoreByHost).not.toHaveBeenCalled();
  });

  it('rejects an unknown store domain', async () => {
    const guard = build();
    storesService.resolveStoreByHost.mockResolvedValue(null);

    const req: any = { headers: { host: 'not-a-store.test' } };
    await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
      BadRequestException,
    );
    expect(req.companyId).toBeUndefined();
  });

  describe('host header precedence', () => {
    it('prefers x-store-host over x-forwarded-host and host', async () => {
      const guard = build();
      storesService.resolveStoreByHost.mockResolvedValue(resolved());

      await guard.canActivate(
        makeCtx({
          headers: {
            'x-store-host': 'explicit.test',
            'x-forwarded-host': 'forwarded.test',
            host: 'origin.test',
          },
        }),
      );
      expect(storesService.resolveStoreByHost).toHaveBeenCalledWith(
        'explicit.test',
      );
    });

    it('falls back to x-forwarded-host before host', async () => {
      const guard = build();
      storesService.resolveStoreByHost.mockResolvedValue(resolved());

      await guard.canActivate(
        makeCtx({
          headers: {
            'x-forwarded-host': 'forwarded.test',
            host: 'origin.test',
          },
        }),
      );
      expect(storesService.resolveStoreByHost).toHaveBeenCalledWith(
        'forwarded.test',
      );
    });
  });

  describe('host normalisation', () => {
    it('strips the port', async () => {
      const guard = build();
      storesService.resolveStoreByHost.mockResolvedValue(resolved());

      await guard.canActivate(makeCtx({ headers: { host: 'shop.test:3000' } }));
      expect(storesService.resolveStoreByHost).toHaveBeenCalledWith(
        'shop.test',
      );
    });

    it('lowercases the host so casing cannot split tenants', async () => {
      const guard = build();
      storesService.resolveStoreByHost.mockResolvedValue(resolved());

      await guard.canActivate(makeCtx({ headers: { host: 'SHOP.TEST' } }));
      expect(storesService.resolveStoreByHost).toHaveBeenCalledWith(
        'shop.test',
      );
    });

    it('trims surrounding whitespace', async () => {
      const guard = build();
      storesService.resolveStoreByHost.mockResolvedValue(resolved());

      await guard.canActivate(makeCtx({ headers: { host: '  shop.test  ' } }));
      expect(storesService.resolveStoreByHost).toHaveBeenCalledWith(
        'shop.test',
      );
    });
  });

  it('falls back to the request host when the store has no domain recorded', async () => {
    const guard = build();
    storesService.resolveStoreByHost.mockResolvedValue(
      resolved({ domain: undefined, isPrimary: undefined }),
    );

    const req: any = { headers: { host: 'shop.test' } };
    await guard.canActivate(makeCtx(req));
    expect(req.storeDomain).toBe('shop.test');
    expect(req.isPrimaryDomain).toBeNull();
  });
});
