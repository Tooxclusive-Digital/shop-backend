import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { RefreshJwtGuard } from '../refresh.guard';

/**
 * RefreshJwtGuard must accept ONLY the "Refresh" scheme against
 * JWT_REFRESH_SECRET — an access token must never be usable to mint new
 * tokens, and a refresh token must never authenticate a normal route.
 */

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  }) as unknown as ExecutionContext;

describe('RefreshJwtGuard', () => {
  let jwtService: { verifyAsync: jest.Mock };
  let configService: { get: jest.Mock };

  const build = () => {
    jwtService = { verifyAsync: jest.fn() };
    configService = { get: jest.fn().mockReturnValue('refresh-secret') };
    return new RefreshJwtGuard(jwtService as any, configService as any);
  };

  it('rejects a request with no authorization header', async () => {
    const guard = build();
    await expect(guard.canActivate(makeCtx({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a Bearer access token on the refresh route', async () => {
    const guard = build();
    await expect(
      guard.canActivate(
        makeCtx({ headers: { authorization: 'Bearer access-token' } }),
      ),
    ).rejects.toThrow(UnauthorizedException);
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('accepts a valid Refresh token and attaches the payload', async () => {
    const guard = build();
    const payload = { sub: 1, email: 'owner@acme.test' };
    jwtService.verifyAsync.mockResolvedValue(payload);

    const req: any = { headers: { authorization: 'Refresh good-token' } };
    await expect(guard.canActivate(makeCtx(req))).resolves.toBe(true);
    expect(req.user).toEqual(payload);
  });

  it('verifies against JWT_REFRESH_SECRET, not the access secret', async () => {
    const guard = build();
    jwtService.verifyAsync.mockResolvedValue({ sub: 1 });

    await guard.canActivate(
      makeCtx({ headers: { authorization: 'Refresh good-token' } }),
    );
    expect(configService.get).toHaveBeenCalledWith('JWT_REFRESH_SECRET');
    expect(jwtService.verifyAsync).toHaveBeenCalledWith('good-token', {
      secret: 'refresh-secret',
    });
  });

  it('rejects an expired or tampered refresh token', async () => {
    const guard = build();
    jwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));

    const req: any = { headers: { authorization: 'Refresh stale' } };
    await expect(guard.canActivate(makeCtx(req))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(req.user).toBeUndefined();
  });
});
