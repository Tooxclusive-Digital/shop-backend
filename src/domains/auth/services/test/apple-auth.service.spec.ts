/// <reference types="jest" />
import { generateKeyPairSync, type KeyObject } from 'crypto';
import * as jwt from 'jsonwebtoken';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { AppleAuthService } from 'src/domains/auth/services/apple-auth.service';

// Apple signs ID tokens with RS256; our client secret is ES256 (.p8).
const apple = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ours = generateKeyPairSync('ec', { namedCurve: 'P-256' });

const SERVICES_ID = 'com.salescenta.web';
const settings: Record<string, string> = {
  APPLE_TEAM_ID: 'TEAM123',
  APPLE_SERVICES_ID: SERVICES_ID,
  APPLE_KEY_ID: 'KEY123',
  // One-line env form, as Railway holds it.
  APPLE_PRIVATE_KEY: (
    ours.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  ).replace(/\n/g, '\\n'),
  APPLE_REDIRECT_URI: 'https://admin.example.com/login',
};

function jwks(key: KeyObject, kid: string) {
  return {
    keys: [{ ...key.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }],
  };
}

function idToken(
  claims: Record<string, unknown> = {},
  opts: {
    key?: KeyObject;
    kid?: string;
    expiresIn?: number;
    audience?: string;
    issuer?: string;
  } = {},
) {
  return jwt.sign(
    {
      sub: '001234.abcd',
      email: 'Ada@Example.com',
      email_verified: 'true',
      ...claims,
    },
    opts.key ?? apple.privateKey,
    {
      algorithm: 'RS256',
      keyid: opts.kid ?? 'apple-key-1',
      issuer: opts.issuer ?? 'https://appleid.apple.com',
      audience: opts.audience ?? SERVICES_ID,
      expiresIn: opts.expiresIn ?? 600,
    },
  );
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe('AppleAuthService', () => {
  let service: AppleAuthService;
  let fetchMock: jest.SpyInstance;
  let config: Record<string, string | undefined>;

  beforeEach(() => {
    config = { ...settings };
    service = new AppleAuthService(
      { get: (k: string) => config[k] } as unknown as ConfigService,
      { warn: jest.fn(), error: jest.fn() } as unknown as PinoLogger,
    );
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(jsonResponse(jwks(apple.publicKey, 'apple-key-1')));
  });

  afterEach(() => fetchMock.mockRestore());

  describe('verifyIdToken', () => {
    it("returns Apple's user ID and the lowercased email", async () => {
      await expect(service.verifyIdToken(idToken())).resolves.toEqual({
        sub: '001234.abcd',
        email: 'ada@example.com',
        isPrivateEmail: false,
      });
    });

    it('marks a Hide My Email relay address', async () => {
      const profile = await service.verifyIdToken(
        idToken({
          email: 'x1y2@privaterelay.appleid.com',
          is_private_email: true,
        }),
      );
      expect(profile.isPrivateEmail).toBe(true);
    });

    it('fetches the keys once, and again for a key it has not seen', async () => {
      await service.verifyIdToken(idToken());
      await service.verifyIdToken(idToken());
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          keys: [
            ...jwks(apple.publicKey, 'apple-key-1').keys,
            ...jwks(stranger.publicKey, 'apple-key-2').keys,
          ],
        }),
      );
      await service.verifyIdToken(
        idToken({}, { key: stranger.privateKey, kid: 'apple-key-2' }),
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'signed by someone else',
        () => idToken({}, { key: stranger.privateKey }),
      ],
      ['for another app', () => idToken({}, { audience: 'com.other.app' })],
      ['not from Apple', () => idToken({}, { issuer: 'https://evil.example' })],
      ['expired', () => idToken({}, { expiresIn: -10 })],
      ['with an unverified email', () => idToken({ email_verified: 'false' })],
      ['with no email', () => idToken({ email: undefined })],
      ['with an unknown key', () => idToken({}, { kid: 'nope' })],
    ])('refuses a token %s', async (_label, make) => {
      const token = make();
      await expect(service.verifyIdToken(token)).rejects.toThrow(
        'Apple sign-in failed',
      );
    });

    it('says so when Apple sign-in is not set up', async () => {
      config.APPLE_PRIVATE_KEY = undefined;
      await expect(service.verifyIdToken(idToken())).rejects.toThrow(
        'Apple sign-in is not configured',
      );
    });
  });

  describe('exchangeCode', () => {
    it('sends a client secret signed with our key and returns the refresh token', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ refresh_token: 'r-token', id_token: 'x' }),
      );

      await expect(service.exchangeCode('the-code')).resolves.toBe('r-token');

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://appleid.apple.com/auth/token');
      const form = new URLSearchParams(init.body);
      expect(form.get('code')).toBe('the-code');
      expect(form.get('client_id')).toBe(SERVICES_ID);
      expect(form.get('grant_type')).toBe('authorization_code');
      expect(form.get('redirect_uri')).toBe(settings.APPLE_REDIRECT_URI);

      const secret = jwt.verify(form.get('client_secret')!, ours.publicKey, {
        algorithms: ['ES256'],
        complete: true,
      }) as jwt.Jwt;
      expect(secret.header.kid).toBe('KEY123');
      expect(secret.payload).toMatchObject({
        iss: 'TEAM123',
        sub: SERVICES_ID,
        aud: 'https://appleid.apple.com',
      });
    });

    it('returns null, not an error, when Apple refuses', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ error: 'invalid_grant' }, 400),
      );
      await expect(service.exchangeCode('used-code')).resolves.toBeNull();
    });

    it('returns null when not set up', async () => {
      config.APPLE_KEY_ID = undefined;
      await expect(service.exchangeCode('code')).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('revoke', () => {
    it('revokes the refresh token', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({}));
      await expect(service.revoke('r-token')).resolves.toBe(true);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://appleid.apple.com/auth/revoke');
      const form = new URLSearchParams(init.body);
      expect(form.get('token')).toBe('r-token');
      expect(form.get('token_type_hint')).toBe('refresh_token');
    });

    it('never throws when Apple is down', async () => {
      fetchMock.mockRejectedValueOnce(new Error('network'));
      await expect(service.revoke('r-token')).resolves.toBe(false);
    });
  });
});
