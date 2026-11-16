import { Controller, Get } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  appVersionAtLeast,
  isBrowser,
  isLegacyApp,
  requestAppVersion,
  runWithAppVersion,
} from '../app-version';
import {
  AppVersionInterceptor,
  appVersionFrom,
} from '../app-version.interceptor';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const ANDROID_APP = 'okhttp/4.12.0';
const IOS_APP = 'SalesCenta/14 CFNetwork/3826.600.41 Darwin/25.0.0';

describe('isBrowser', () => {
  it('is true only for a "Mozilla/" User-Agent', () => {
    expect(isBrowser(CHROME)).toBe(true);
    expect(isBrowser(ANDROID_APP)).toBe(false);
    expect(isBrowser(IOS_APP)).toBe(false);
    expect(isBrowser(undefined)).toBe(false);
  });
});

describe('isLegacyApp', () => {
  it('is an app that sends no version (1.1.1, the POS app)', () => {
    expect(isLegacyApp(ANDROID_APP)).toBe(true);
    expect(isLegacyApp(IOS_APP)).toBe(true);
    expect(isLegacyApp(undefined)).toBe(true);
  });

  it('is never a browser', () => {
    expect(isLegacyApp(CHROME)).toBe(false);
    expect(isLegacyApp(CHROME, undefined)).toBe(false);
  });

  it("isn't an app that sends its version (2.0.0 on)", () => {
    expect(isLegacyApp(ANDROID_APP, '2.0.0')).toBe(false);
    expect(runWithAppVersion('2.0.0', () => isLegacyApp(IOS_APP))).toBe(false);
  });

  it('reads the version only inside its own request', async () => {
    await runWithAppVersion('2.0.0', async () => {
      await new Promise((resolve) => setImmediate(resolve));
      expect(isLegacyApp(ANDROID_APP)).toBe(false);
    });
    expect(isLegacyApp(ANDROID_APP)).toBe(true);
  });
});

describe('appVersionFrom', () => {
  it('takes the trimmed header, or nothing when blank', () => {
    expect(appVersionFrom(undefined)).toBeUndefined();
    expect(appVersionFrom('')).toBeUndefined();
    expect(appVersionFrom('   ')).toBeUndefined();
    expect(appVersionFrom(' 2.0.0 ')).toBe('2.0.0');
    expect(appVersionFrom(['2.0.1', '2.0.0'])).toBe('2.0.1');
    expect(appVersionFrom('9'.repeat(100))).toHaveLength(32);
  });
});

@Controller('probe')
class ProbeController {
  @Get()
  async probe() {
    // After an await, as the location checks are.
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { appVersion: requestAppVersion() ?? null };
  }
}

describe('AppVersionInterceptor', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: AppVersionInterceptor },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(() => app.close());

  const probe = (headers: Record<string, string> = {}) =>
    app
      .inject({ method: 'GET', url: '/probe', headers })
      .then((res) => res.json());

  it('makes X-App-Version readable in the handler', async () => {
    await expect(probe({ 'x-app-version': '2.0.0' })).resolves.toEqual({
      appVersion: '2.0.0',
    });
  });

  it('reads nothing when the header is missing', async () => {
    await expect(probe()).resolves.toEqual({ appVersion: null });
  });

  it('keeps each request to its own version', async () => {
    const results = await Promise.all([
      probe({ 'x-app-version': '2.0.0' }),
      probe(),
      probe({ 'x-app-version': '2.0.1' }),
    ]);
    expect(results).toEqual([
      { appVersion: '2.0.0' },
      { appVersion: null },
      { appVersion: '2.0.1' },
    ]);
  });
});

describe('appVersionAtLeast', () => {
  it('compares each number in turn', () => {
    expect(appVersionAtLeast('2.0.1', '2.0.1')).toBe(true);
    expect(appVersionAtLeast('2.0.1', '2.0.10')).toBe(true);
    expect(appVersionAtLeast('2.0.1', '2.1')).toBe(true);
    expect(appVersionAtLeast('2.0.1', '2.0.0')).toBe(false);
    expect(appVersionAtLeast('2.0.1', '1.9.9')).toBe(false);
  });

  it("is false without a version, or with one it can't read", () => {
    expect(appVersionAtLeast('2.0.1', undefined)).toBe(false);
    expect(appVersionAtLeast('2.0.1', 'unknown')).toBe(false);
  });

  it('ignores a pre-release tag', () => {
    expect(appVersionAtLeast('2.0.1', '2.0.1-beta.2')).toBe(true);
  });

  it("reads the request's own version by default", async () => {
    expect(appVersionAtLeast('2.0.1')).toBe(false);
    await runWithAppVersion('2.0.1', async () => {
      expect(appVersionAtLeast('2.0.1')).toBe(true);
    });
  });
});
