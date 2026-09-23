import { BadRequestException } from '@nestjs/common';
import { Environment } from '@apple/app-store-server-library';
import { AppleIapService } from '../apple-iap.service';

/**
 * AppleIapService owns credential handling and the production/sandbox
 * fallback. Apple doesn't tell you which environment a JWS came from until
 * after it's decoded, so the fallback is load-bearing: get it wrong and
 * either sandbox purchases are rejected or production ones are.
 */

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  readFileSync: jest.fn(() => Buffer.from('fake-root-ca')),
}));

const verifyAndDecodeTransaction = jest.fn();
const verifyAndDecodeNotification = jest.fn();
const verifierCtor = jest.fn();
const apiClientCtor = jest.fn();

jest.mock('@apple/app-store-server-library', () => {
  const actual = jest.requireActual('@apple/app-store-server-library');
  return {
    ...actual,
    SignedDataVerifier: class {
      constructor(...args: unknown[]) {
        verifierCtor(...args);
      }
      verifyAndDecodeTransaction = (...a: unknown[]) =>
        verifyAndDecodeTransaction(...a);
      verifyAndDecodeNotification = (...a: unknown[]) =>
        verifyAndDecodeNotification(...a);
    },
    AppStoreServerAPIClient: class {
      constructor(...args: unknown[]) {
        apiClientCtor(...args);
      }
    },
  };
});

const CONFIG: Record<string, string> = {
  APPLE_IAP_BUNDLE_ID: 'com.app.bundle',
  APPLE_IAP_KEY_ID: 'key-123',
  APPLE_IAP_ISSUER_ID: 'issuer-456',
  // "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----" in base64
  APPLE_IAP_PRIVATE_KEY_BASE64: Buffer.from('PEM-CONTENT').toString('base64'),
  APPLE_IAP_APP_APPLE_ID: '6740000000',
};

describe('AppleIapService', () => {
  let plans: { getByAppleProductId: jest.Mock };

  const build = (
    overrides: Partial<Record<string, string | undefined>> = {},
  ) => {
    jest.clearAllMocks();
    const merged = { ...CONFIG, ...overrides };
    const config = {
      get: jest.fn((k: string) => merged[k]),
    };
    plans = { getByAppleProductId: jest.fn() };
    return new AppleIapService(config as any, plans as any);
  };

  describe('credential configuration', () => {
    it.each([
      ['APPLE_IAP_BUNDLE_ID'],
      ['APPLE_IAP_KEY_ID'],
      ['APPLE_IAP_ISSUER_ID'],
      ['APPLE_IAP_PRIVATE_KEY_BASE64'],
    ])('throws a clear error when %s is missing', (key) => {
      const svc = build({ [key]: undefined });
      expect(() => svc.getApiClient(Environment.PRODUCTION)).toThrow(
        BadRequestException,
      );
      expect(() => svc.getApiClient(Environment.PRODUCTION)).toThrow(key);
    });

    it('base64-decodes the private key before handing it to the client', () => {
      const svc = build();
      svc.getApiClient(Environment.PRODUCTION);

      const [pem] = apiClientCtor.mock.calls[0];
      expect(pem).toBe('PEM-CONTENT');
    });

    it('passes keyId, issuerId and bundleId through to the API client', () => {
      const svc = build();
      svc.getApiClient(Environment.SANDBOX);

      const [, keyId, issuerId, bundleId, env] = apiClientCtor.mock.calls[0];
      expect(keyId).toBe('key-123');
      expect(issuerId).toBe('issuer-456');
      expect(bundleId).toBe('com.app.bundle');
      expect(env).toBe(Environment.SANDBOX);
    });
  });

  describe('API client caching', () => {
    it('reuses the client for the same environment', () => {
      const svc = build();
      const a = svc.getApiClient(Environment.PRODUCTION);
      const b = svc.getApiClient(Environment.PRODUCTION);

      expect(a).toBe(b);
      expect(apiClientCtor).toHaveBeenCalledTimes(1);
    });

    it('builds a distinct client when the environment changes', () => {
      const svc = build();
      svc.getApiClient(Environment.PRODUCTION);
      svc.getApiClient(Environment.SANDBOX);

      expect(apiClientCtor).toHaveBeenCalledTimes(2);
      expect(apiClientCtor.mock.calls[1][4]).toBe(Environment.SANDBOX);
    });

    /**
     * The cache holds a single entry keyed by environment, so alternating
     * between production and sandbox rebuilds the client every time rather
     * than serving either from cache. Correct, but not actually a cache
     * under the mixed traffic this fallback design produces.
     */
    it('rebuilds on every call when environments alternate', () => {
      const svc = build();
      svc.getApiClient(Environment.PRODUCTION);
      svc.getApiClient(Environment.SANDBOX);
      svc.getApiClient(Environment.PRODUCTION);
      svc.getApiClient(Environment.SANDBOX);

      expect(apiClientCtor).toHaveBeenCalledTimes(4);
    });
  });

  describe('verifyTransaction — environment fallback', () => {
    it('returns the production result when production verification succeeds', async () => {
      const svc = build();
      verifyAndDecodeTransaction.mockResolvedValueOnce({ transactionId: 't1' });

      await expect(svc.verifyTransaction('jws')).resolves.toEqual({
        transactionId: 't1',
      });
      expect(verifierCtor).toHaveBeenCalledTimes(1);
      expect(verifierCtor.mock.calls[0][2]).toBe(Environment.PRODUCTION);
    });

    it('falls back to sandbox when production verification fails', async () => {
      const svc = build();
      verifyAndDecodeTransaction
        .mockRejectedValueOnce(new Error('prod failed'))
        .mockResolvedValueOnce({ transactionId: 'sandbox-1' });

      await expect(svc.verifyTransaction('jws')).resolves.toEqual({
        transactionId: 'sandbox-1',
      });
      expect(verifierCtor.mock.calls[1][2]).toBe(Environment.SANDBOX);
    });

    /**
     * When both environments reject the JWS, the PRODUCTION error is
     * surfaced — the sandbox failure is only logged. For a forged token
     * that means the caller sees the production-side reason.
     */
    it('throws the production error when both environments fail', async () => {
      const svc = build();
      verifyAndDecodeTransaction
        .mockRejectedValueOnce(new Error('PROD-REASON'))
        .mockRejectedValueOnce(new Error('SANDBOX-REASON'));

      await expect(svc.verifyTransaction('forged')).rejects.toThrow(
        'PROD-REASON',
      );
    });

    it('never returns a payload when verification fails in both environments', async () => {
      const svc = build();
      verifyAndDecodeTransaction
        .mockRejectedValueOnce(new Error('a'))
        .mockRejectedValueOnce(new Error('b'));

      await expect(svc.verifyTransaction('forged')).rejects.toBeInstanceOf(
        Error,
      );
    });

    it('enables online checks and pins the configured bundle id', async () => {
      const svc = build();
      verifyAndDecodeTransaction.mockResolvedValueOnce({});
      await svc.verifyTransaction('jws');

      const [, enableOnlineChecks, , bundleId] = verifierCtor.mock.calls[0];
      expect(enableOnlineChecks).toBe(true);
      expect(bundleId).toBe('com.app.bundle');
    });

    /**
     * Apple's verifier refuses to build for Production without the app's
     * numeric Apple ID — without it every live App Store purchase failed
     * to confirm. Sandbox ignores it.
     */
    it('passes the numeric app Apple ID to the production verifier only', async () => {
      const svc = build();
      verifyAndDecodeTransaction
        .mockRejectedValueOnce(new Error('prod failed'))
        .mockResolvedValueOnce({});
      await svc.verifyTransaction('jws');

      expect(verifierCtor.mock.calls[0][2]).toBe(Environment.PRODUCTION);
      expect(verifierCtor.mock.calls[0][4]).toBe(6740000000);
      expect(verifierCtor.mock.calls[1][2]).toBe(Environment.SANDBOX);
      expect(verifierCtor.mock.calls[1][4]).toBeUndefined();
    });

    it('still verifies sandbox transactions when the app Apple ID is not configured', async () => {
      const svc = build({ APPLE_IAP_APP_APPLE_ID: undefined });
      verifyAndDecodeTransaction.mockResolvedValueOnce({ transactionId: 's1' });

      await expect(svc.verifyTransaction('jws')).resolves.toEqual({
        transactionId: 's1',
      });
      expect(verifierCtor).toHaveBeenCalledTimes(1);
      expect(verifierCtor.mock.calls[0][2]).toBe(Environment.SANDBOX);
    });
  });

  describe('decodeNotification — environment fallback', () => {
    it('returns the production result when it succeeds', async () => {
      const svc = build();
      verifyAndDecodeNotification.mockResolvedValueOnce({
        notificationType: 'X',
      });

      await expect(svc.decodeNotification('payload')).resolves.toEqual({
        notificationType: 'X',
      });
    });

    it('falls back to sandbox when production decoding fails', async () => {
      const svc = build();
      verifyAndDecodeNotification
        .mockRejectedValueOnce(new Error('prod failed'))
        .mockResolvedValueOnce({ notificationType: 'SANDBOX' });

      await expect(svc.decodeNotification('payload')).resolves.toEqual({
        notificationType: 'SANDBOX',
      });
    });

    it('propagates the sandbox error when both fail', async () => {
      const svc = build();
      verifyAndDecodeNotification
        .mockRejectedValueOnce(new Error('prod'))
        .mockRejectedValueOnce(new Error('SANDBOX-REASON'));

      await expect(svc.decodeNotification('payload')).rejects.toThrow(
        'SANDBOX-REASON',
      );
    });
  });

  describe('mapProductIdToPlan', () => {
    it('returns the resolved plan and billing cycle', async () => {
      const svc = build();
      plans.getByAppleProductId.mockResolvedValue({
        plan: { id: 'plan-1' },
        billingCycle: 'monthly',
      });

      await expect(svc.mapProductIdToPlan('com.app.growth')).resolves.toEqual({
        plan: { id: 'plan-1' },
        billingCycle: 'monthly',
      });
    });

    it('rejects an unrecognised product id rather than defaulting a plan', async () => {
      const svc = build();
      plans.getByAppleProductId.mockResolvedValue(null);

      await expect(svc.mapProductIdToPlan('com.app.unknown')).rejects.toThrow(
        BadRequestException,
      );
      await expect(svc.mapProductIdToPlan('com.app.unknown')).rejects.toThrow(
        'com.app.unknown',
      );
    });
  });
});
