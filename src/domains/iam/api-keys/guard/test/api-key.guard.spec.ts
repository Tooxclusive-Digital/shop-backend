import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKeyGuard } from '../api-key.guard';

/**
 * ApiKeyGuard establishes tenant context for the external API: it sets
 * req.companyId from the verified key. Everything downstream trusts that
 * value, so a key must never resolve to the wrong company or pass unverified.
 */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  }) as unknown as ExecutionContext;

const key = (over: any = {}) => ({
  id: 'key-1',
  companyId: 'company-a',
  scopes: ['orders:read'],
  storeId: null,
  allowedOrigins: null,
  ...over,
});

describe('ApiKeyGuard', () => {
  let apiKeysService: { verifyRawKey: jest.Mock; ensureScope: jest.Mock };
  let reflector: { get: jest.Mock };

  const build = (scopes: string[] = []) => {
    apiKeysService = { verifyRawKey: jest.fn(), ensureScope: jest.fn() };
    reflector = { get: jest.fn().mockReturnValue(scopes) };
    return new ApiKeyGuard(apiKeysService as any, reflector as any);
  };

  describe('key presence and validity', () => {
    it('rejects a request with no x-api-key header', async () => {
      const guard = build();
      await expect(guard.canActivate(makeCtx({ headers: {} }))).rejects.toThrow(
        UnauthorizedException,
      );
      expect(apiKeysService.verifyRawKey).not.toHaveBeenCalled();
    });

    it('rejects a non-string key header', async () => {
      const guard = build();
      await expect(
        guard.canActivate(makeCtx({ headers: { 'x-api-key': ['a', 'b'] } })),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects an invalid or expired key', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(null);
      await expect(
        guard.canActivate(makeCtx({ headers: { 'x-api-key': 'bad' } })),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('tenant context', () => {
    it('attaches companyId from the verified key', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ companyId: 'company-b' }),
      );

      const req: any = { headers: { 'x-api-key': 'good' } };
      await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
      expect(req.companyId).toBe('company-b');
      expect(req.apiKey).toMatchObject({
        id: 'key-1',
        scopes: ['orders:read'],
      });
    });

    it('derives tenant context from the key, never from a client header', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ companyId: 'company-a' }),
      );

      // A caller attempting to spoof another tenant via headers.
      const req: any = {
        headers: { 'x-api-key': 'good', 'x-company-id': 'company-victim' },
        companyId: 'company-victim',
      };
      await guard.canActivate(makeCtx(req));
      expect(req.companyId).toBe('company-a');
    });

    it('attaches storeId when the key is scoped to a store', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ storeId: 'store-1' }),
      );

      const req: any = { headers: { 'x-api-key': 'good' } };
      await guard.canActivate(makeCtx(req));
      expect(req.storeId).toBe('store-1');
    });

    it('leaves storeId unset for a company-wide key', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(key({ storeId: null }));

      const req: any = { headers: { 'x-api-key': 'good' } };
      await guard.canActivate(makeCtx(req));
      expect(req.storeId).toBeUndefined();
    });
  });

  describe('origin allowlist', () => {
    it('allows a request whose origin is on the allowlist', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ allowedOrigins: ['https://shop.test'] }),
      );
      await expect(
        guard.canActivate(
          makeCtx({
            headers: { 'x-api-key': 'good', origin: 'https://shop.test' },
          }),
        ),
      ).resolves.toBe(true);
    });

    it('blocks a request from an origin not on the allowlist', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ allowedOrigins: ['https://shop.test'] }),
      );
      await expect(
        guard.canActivate(
          makeCtx({
            headers: { 'x-api-key': 'good', origin: 'https://evil.test' },
          }),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks when the allowlist is set but no origin is present', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ allowedOrigins: ['https://shop.test'] }),
      );
      await expect(
        guard.canActivate(makeCtx({ headers: { 'x-api-key': 'good' } })),
      ).rejects.toThrow(ForbiddenException);
    });

    it('derives the origin from the referer when origin is absent', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ allowedOrigins: ['https://shop.test'] }),
      );
      await expect(
        guard.canActivate(
          makeCtx({
            headers: {
              'x-api-key': 'good',
              referer: 'https://shop.test/products/1',
            },
          }),
        ),
      ).resolves.toBe(true);
    });

    it('skips the origin check when the key has no allowlist', async () => {
      const guard = build();
      apiKeysService.verifyRawKey.mockResolvedValue(
        key({ allowedOrigins: null }),
      );
      await expect(
        guard.canActivate(
          makeCtx({
            headers: { 'x-api-key': 'good', origin: 'https://anywhere.test' },
          }),
        ),
      ).resolves.toBe(true);
    });
  });

  describe('scope enforcement', () => {
    it('delegates to ensureScope when the route declares scopes', async () => {
      const guard = build(['orders:write']);
      const verified = key();
      apiKeysService.verifyRawKey.mockResolvedValue(verified);

      await guard.canActivate(makeCtx({ headers: { 'x-api-key': 'good' } }));
      expect(apiKeysService.ensureScope).toHaveBeenCalledWith(verified, [
        'orders:write',
      ]);
    });

    it('propagates a scope rejection', async () => {
      const guard = build(['orders:write']);
      apiKeysService.verifyRawKey.mockResolvedValue(key());
      apiKeysService.ensureScope.mockImplementation(() => {
        throw new ForbiddenException('Missing scope');
      });

      await expect(
        guard.canActivate(makeCtx({ headers: { 'x-api-key': 'good' } })),
      ).rejects.toThrow(ForbiddenException);
    });

    it('skips scope enforcement when the route declares none', async () => {
      const guard = build([]);
      apiKeysService.verifyRawKey.mockResolvedValue(key());

      await guard.canActivate(makeCtx({ headers: { 'x-api-key': 'good' } }));
      expect(apiKeysService.ensureScope).not.toHaveBeenCalled();
    });
  });
});
