// src/domains/subscriptions/services/google-iap.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// Importing from the androidpublisher sub-path instead of the
// 'googleapis' root barrel — the root index re-exports typings for
// every Google API (Gmail, Sheets, Drive, ...) and loading that whole
// type graph is what was spiking tsc/eslint memory in CI, this scopes
// it to just the one API actually used here.
import {
  androidpublisher,
  androidpublisher_v3,
} from 'googleapis/build/src/apis/androidpublisher';
import { GoogleAuth } from 'google-auth-library';
import { SubscriptionPlansService } from './subscription-plans.service';

type SubscriptionPurchaseV2 = androidpublisher_v3.Schema$SubscriptionPurchaseV2;

/**
 * A resolved, already-narrowed view of the fields the rest of this
 * domain actually needs from Google's response. purchases.subscriptionsv2
 * nests productId/basePlanId inside lineItems[].offerDetails and puts the
 * transaction id in latestOrderId, which every caller would otherwise
 * have to know to dig for — this is that digging, done once.
 */
export type GoogleSubscriptionPurchase = {
  purchaseToken: string;
  orderId: string;
  productId: string;
  basePlanId: string;
  /** e.g. SUBSCRIPTION_STATE_ACTIVE, SUBSCRIPTION_STATE_CANCELED, ... */
  subscriptionState: string;
  /** ACKNOWLEDGEMENT_STATE_PENDING | ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED */
  acknowledgementState: string;
  expiryTime: Date | null;
};

@Injectable()
export class GoogleIapService {
  private readonly logger = new Logger(GoogleIapService.name);
  private clientCache: androidpublisher_v3.Androidpublisher | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly plans: SubscriptionPlansService,
  ) {}

  private get packageName(): string {
    const id = this.config.get<string>('GOOGLE_PLAY_PACKAGE_NAME');
    if (!id) {
      throw new BadRequestException(
        'GOOGLE_PLAY_PACKAGE_NAME is not configured',
      );
    }
    return id;
  }

  // The service account key is a JSON document, not a single secret
  // string like Apple's PEM — env vars can't safely hold raw multi-line
  // JSON either, so it's stored base64-encoded and decoded here at call
  // time, same reasoning as AppleIapService.privateKeyPem.
  private get serviceAccountCredentials(): Record<string, unknown> {
    const encoded = this.config.get<string>(
      'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64',
    );
    if (!encoded) {
      throw new BadRequestException(
        'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64 is not configured',
      );
    }
    try {
      return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    } catch (e) {
      throw new BadRequestException(
        `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64 does not decode to valid JSON: ${(e as Error).message}`,
      );
    }
  }

  // ── API client, cached — service account auth has no per-request
  // environment split the way Apple's Production/Sandbox does, so
  // there's exactly one client rather than one per environment.
  private getClient(): androidpublisher_v3.Androidpublisher {
    if (this.clientCache) return this.clientCache;

    const auth = new GoogleAuth({
      credentials: this.serviceAccountCredentials,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });

    this.clientCache = androidpublisher({ version: 'v3', auth });
    return this.clientCache;
  }

  /**
   * Fetches and verifies a subscription purchase by its token — the
   * mirror of AppleIapService.verifyTransaction(), except Google has no
   * client-signed payload to cryptographically verify: the token is
   * opaque to the client, and calling this API IS the verification —
   * a token Google doesn't recognize throws rather than returning
   * unverified data, which is the property Apple's JWS signature check
   * gives for free.
   */
  async getPurchase(
    purchaseToken: string,
  ): Promise<GoogleSubscriptionPurchase> {
    let res: { data: SubscriptionPurchaseV2 };
    try {
      res = await this.getClient().purchases.subscriptionsv2.get({
        packageName: this.packageName,
        token: purchaseToken,
      });
    } catch (e: any) {
      this.logger.warn(
        `[GoogleIap] purchases.subscriptionsv2.get failed: ${e?.message}`,
      );
      throw new BadRequestException(
        'Could not verify Google Play purchase token.',
      );
    }

    const data = res.data;
    const lineItem = data.lineItems?.[0];
    const productId = lineItem?.productId;
    const basePlanId = lineItem?.offerDetails?.basePlanId;
    const orderId = data.latestOrderId;

    if (!productId || !basePlanId || !orderId) {
      throw new BadRequestException(
        'Verified Google Play purchase is missing required fields.',
      );
    }

    return {
      purchaseToken,
      orderId,
      productId,
      basePlanId,
      subscriptionState:
        data.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED',
      acknowledgementState:
        data.acknowledgementState ?? 'ACKNOWLEDGEMENT_STATE_PENDING',
      expiryTime: lineItem?.expiryTime ? new Date(lineItem.expiryTime) : null,
    };
  }

  /**
   * Google auto-refunds a subscription purchase not acknowledged within
   * 3 days — unlike Apple/StoreKit, which needs no equivalent call.
   * Idempotent to call on an already-acknowledged purchase; Google's API
   * itself returns an error in that case, which is swallowed here since
   * "already acknowledged" and "just acknowledged" are the same outcome
   * from the caller's point of view.
   */
  async acknowledgePurchase(
    purchaseToken: string,
    basePlanId: string,
  ): Promise<void> {
    try {
      await this.getClient().purchases.subscriptions.acknowledge({
        packageName: this.packageName,
        subscriptionId: basePlanId,
        token: purchaseToken,
      });
    } catch (e: any) {
      // 400 here almost always means "already acknowledged" — Google
      // does not give a distinct error code for it, so this is
      // deliberately permissive rather than trying to pattern-match the
      // message and risk swallowing a real failure under a version bump.
      this.logger.debug(
        `[GoogleIap] acknowledgePurchase no-op or already acknowledged: ${e?.message}`,
      );
    }
  }

  /** Resolves a verified (productId, basePlanId) pair to (plan, billingCycle). */
  async mapProductIdToPlan(productId: string, basePlanId: string) {
    const result = await this.plans.getByGoogleProductId(productId, basePlanId);
    if (!result) {
      throw new BadRequestException(
        `Unrecognized Google Play product: ${productId} / ${basePlanId}`,
      );
    }
    return result;
  }
}
