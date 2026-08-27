/// <reference types="jest" />
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformAdminGuard } from '../platform-admin.guard';

const SECRET = 'a-real-looking-platform-secret';

function contextWithKey(key?: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: key === undefined ? {} : { 'x-internal-key': key },
      }),
    }),
  } as unknown as ExecutionContext;
}

function guardWith(configured: string | undefined) {
  const config = {
    get: jest.fn().mockReturnValue(configured),
  } as unknown as ConfigService;
  return new PlatformAdminGuard(config);
}

describe('PlatformAdminGuard', () => {
  it('allows a request whose key matches the configured secret', () => {
    expect(guardWith(SECRET).canActivate(contextWithKey(SECRET))).toBe(true);
  });

  it('rejects a wrong key', () => {
    expect(() => guardWith(SECRET).canActivate(contextWithKey('nope'))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a missing key', () => {
    expect(() => guardWith(SECRET).canActivate(contextWithKey())).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a non-string key (e.g. a repeated header parsed as an array)', () => {
    expect(() =>
      guardWith(SECRET).canActivate(contextWithKey([SECRET, SECRET])),
    ).toThrow(UnauthorizedException);
  });

  it('rejects an empty key even though it is a string', () => {
    expect(() => guardWith(SECRET).canActivate(contextWithKey(''))).toThrow(
      UnauthorizedException,
    );
  });

  // The important one: an unset secret must never mean "allow everyone".
  // Platform routes can push to every merchant, so this fails closed.
  it('rejects everything when no secret is configured, including an empty key', () => {
    expect(() =>
      guardWith(undefined).canActivate(contextWithKey('anything')),
    ).toThrow(UnauthorizedException);
    expect(() => guardWith(undefined).canActivate(contextWithKey(''))).toThrow(
      UnauthorizedException,
    );
    expect(() => guardWith('').canActivate(contextWithKey(''))).toThrow(
      UnauthorizedException,
    );
  });

  it('does not throw on a length mismatch (timingSafeEqual would)', () => {
    expect(() =>
      guardWith(SECRET).canActivate(contextWithKey('short')),
    ).toThrow(UnauthorizedException);
  });
});
