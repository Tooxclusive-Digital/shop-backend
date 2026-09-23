// src/domains/subscriptions/services/apple-iap.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import {
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library';
import { SubscriptionPlansService } from './subscription-plans.service';

// Apple only publishes verification against its own root CAs — this is a
// public trust anchor, not a secret, so it's bundled in the repo rather
// than read from an env var. Only the G3 root is needed for App Store
// Server / StoreKit 2 signed data (matches Apple's own sample code).
const ROOT_CA_PATH = path.join(__dirname, '../certs/AppleRootCA-G3.cer');

@Injectable()
export class AppleIapService {
  private readonly logger = new Logger(AppleIapService.name);
  private verifierCache: {
    env: Environment;
    verifier: SignedDataVerifier;
  } | null = null;
  private apiClientCache: {
    env: Environment;
    client: AppStoreServerAPIClient;
  } | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly plans: SubscriptionPlansService,
  ) {}

  private get bundleId(): string {
    const id = this.config.get<string>('APPLE_IAP_BUNDLE_ID');
    if (!id)
      throw new BadRequestException('APPLE_IAP_BUNDLE_ID is not configured');
    return id;
  }

  private get keyId(): string {
    const id = this.config.get<string>('APPLE_IAP_KEY_ID');
    if (!id)
      throw new BadRequestException('APPLE_IAP_KEY_ID is not configured');
    return id;
  }

  private get issuerId(): string {
    const id = this.config.get<string>('APPLE_IAP_ISSUER_ID');
    if (!id)
      throw new BadRequestException('APPLE_IAP_ISSUER_ID is not configured');
    return id;
  }

  // Library wants the raw PEM string, not the base64 env value directly —
  // env vars can't safely hold a real multi-line PEM, so it's stored
  // base64-encoded and decoded here at call time.
  private get privateKeyPem(): string {
    const encoded = this.config.get<string>('APPLE_IAP_PRIVATE_KEY_BASE64');
    if (!encoded) {
      throw new BadRequestException(
        'APPLE_IAP_PRIVATE_KEY_BASE64 is not configured',
      );
    }
    return Buffer.from(encoded, 'base64').toString('utf8');
  }

  // The numeric "Apple ID" from App Store Connect → App Information, not
  // the bundle ID. The verifier refuses to build without it for
  // Production, so every live App Store purchase fails to confirm.
  private get appAppleId(): number {
    const raw = this.config.get<string>('APPLE_IAP_APP_APPLE_ID');
    const id = Number(raw);
    if (!raw || !Number.isInteger(id) || id <= 0) {
      throw new BadRequestException(
        'APPLE_IAP_APP_APPLE_ID is not configured (the numeric Apple ID from App Store Connect)',
      );
    }
    return id;
  }

  private loadRootCertificates(): Buffer[] {
    return [fs.readFileSync(ROOT_CA_PATH)];
  }

  // ── Verifier / API client, cached per environment ──────────
  // A transaction's own `environment` field (Sandbox vs Production)
  // determines which client to use for outbound calls — not a global
  // setting — since both fire against the same webhook URL once
  // registered. See apple-webhook.service.ts (Phase 3).
  private getVerifier(environment: Environment): SignedDataVerifier {
    if (this.verifierCache?.env === environment)
      return this.verifierCache.verifier;

    const verifier = new SignedDataVerifier(
      this.loadRootCertificates(),
      true, // enableOnlineChecks
      environment,
      this.bundleId,
      // Required for Production, ignored for Sandbox — read only when
      // needed so sandbox/TestFlight testing works before it's set.
      environment === Environment.PRODUCTION ? this.appAppleId : undefined,
    );
    this.verifierCache = { env: environment, verifier };
    return verifier;
  }

  getApiClient(environment: Environment): AppStoreServerAPIClient {
    if (this.apiClientCache?.env === environment)
      return this.apiClientCache.client;

    const client = new AppStoreServerAPIClient(
      this.privateKeyPem,
      this.keyId,
      this.issuerId,
      this.bundleId,
      environment,
    );
    this.apiClientCache = { env: environment, client };
    return client;
  }

  /**
   * Verifies and decodes a signed transaction JWS sent by the client after
   * a StoreKit purchase. Tries Production first since that's the expected
   * case in real usage; TestFlight/sandbox builds fall back automatically
   * on a verification failure, since Apple doesn't tell you which
   * environment a JWS came from until after you've decoded it.
   */
  async verifyTransaction(
    signedTransactionJWS: string,
  ): Promise<JWSTransactionDecodedPayload> {
    try {
      return await this.getVerifier(
        Environment.PRODUCTION,
      ).verifyAndDecodeTransaction(signedTransactionJWS);
    } catch (prodError) {
      try {
        return await this.getVerifier(
          Environment.SANDBOX,
        ).verifyAndDecodeTransaction(signedTransactionJWS);
      } catch (sandboxError) {
        this.logger.warn(
          `[AppleIap] Transaction verification failed in both environments: ${
            (sandboxError as Error).message
          }`,
        );
        throw prodError;
      }
    }
  }

  /**
   * Decodes an App Store Server Notification V2 envelope (Phase 3's
   * webhook). The environment is read from the decoded payload itself
   * after verification, since notifications for both sandbox and
   * production land on the same registered URL.
   */
  async decodeNotification(
    signedPayload: string,
  ): Promise<ResponseBodyV2DecodedPayload> {
    try {
      return await this.getVerifier(
        Environment.PRODUCTION,
      ).verifyAndDecodeNotification(signedPayload);
    } catch {
      return this.getVerifier(Environment.SANDBOX).verifyAndDecodeNotification(
        signedPayload,
      );
    }
  }

  /** Resolves a verified transaction's productId to (plan, billingCycle). */
  async mapProductIdToPlan(productId: string) {
    const result = await this.plans.getByAppleProductId(productId);
    if (!result) {
      throw new BadRequestException(
        `Unrecognized Apple product ID: ${productId}`,
      );
    }
    return result;
  }
}
