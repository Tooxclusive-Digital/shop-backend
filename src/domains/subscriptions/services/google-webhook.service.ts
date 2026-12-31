// src/domains/subscriptions/services/google-webhook.service.ts
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleIapService } from './google-iap.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { SubscriptionPlansService } from './subscription-plans.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { creditsForCycle } from '../billing-cycle';
import { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';

/**
 * Real-time Developer Notifications — the codes below are not part of
 * googleapis's typed client (RTDN is a Pub/Sub webhook payload, not an
 * API response), so this enum is transcribed from Google's published
 * reference rather than imported. See
 * https://developer.android.com/google/play/billing/rtdn-reference.
 */
enum GoogleNotificationType {
  SUBSCRIPTION_RECOVERED = 1,
  SUBSCRIPTION_RENEWED = 2,
  SUBSCRIPTION_CANCELED = 3,
  SUBSCRIPTION_PURCHASED = 4,
  SUBSCRIPTION_ON_HOLD = 5,
  SUBSCRIPTION_IN_GRACE_PERIOD = 6,
  SUBSCRIPTION_RESTARTED = 7,
  SUBSCRIPTION_DEFERRED = 9,
  SUBSCRIPTION_PAUSED = 10,
  SUBSCRIPTION_REVOKED = 12,
  SUBSCRIPTION_EXPIRED = 13,
}

/** The decoded DeveloperNotification body, subscription events only —
 * see GoogleWebhookController for the Pub/Sub envelope this sits inside. */
export type GoogleDeveloperNotification = {
  packageName: string;
  subscriptionNotification?: {
    notificationType: number;
    purchaseToken: string;
  };
};

/**
 * Parallel to apple-webhook.service.ts, with the same structural
 * difference Apple has: Google identifies the subscriber only by
 * purchaseToken, never by companyId, so every handler resolves that
 * back to a row via getByGooglePurchaseToken() first — which only finds
 * anything for subscribers whose initial purchase went through
 * GoogleSubscriptionPaymentService.confirmPurchase(). A notification for
 * anyone else is unresolvable and gets logged + skipped, not thrown.
 *
 * The other structural difference: unlike Apple's signed JWS, RTDN
 * carries no verifiable payload at all — purchaseToken and
 * notificationType are the only fields, and Google's own docs say the
 * notification only signals that something changed, not what the new
 * state actually is. So every event here re-fetches the purchase via
 * GoogleIapService.getPurchase() and acts on ITS subscriptionState,
 * rather than trusting notificationType to fully describe the outcome.
 */
@Injectable()
export class GoogleWebhookService {
  private readonly logger = new Logger(GoogleWebhookService.name);

  private readonly oauthClient = new OAuth2Client();

  constructor(
    private readonly config: ConfigService,
    private readonly googleIap: GoogleIapService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly plans: SubscriptionPlansService,
    private readonly credits: CreditService,
  ) {}

  /**
   * Verifies the Pub/Sub push request actually came from Google.
   *
   * Unlike Apple's App Store Server Notifications, RTDN carries no
   * verifiable signature on the notification body itself -- the
   * authenticity check happens one layer up, on the HTTP push request:
   * Pub/Sub attaches a Google-signed OIDC bearer token to the
   * Authorization header of every push it sends (configured when the
   * push subscription was created in GCP). This checks that token's
   * signature, issuer, and audience before anything in the body is
   * trusted. See
   * https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions.
   *
   * Throws on failure rather than returning a boolean -- the controller
   * has nothing sensible to do with an unverified request but reject it.
   */
  async verifyPushRequest(
    authorizationHeader: string | undefined,
  ): Promise<void> {
    const audience = this.config.get<string>('GOOGLE_PUBSUB_PUSH_AUDIENCE');
    if (!audience) {
      throw new UnauthorizedException(
        'GOOGLE_PUBSUB_PUSH_AUDIENCE is not configured',
      );
    }

    const token = authorizationHeader?.startsWith('Bearer ')
      ? authorizationHeader.slice('Bearer '.length)
      : undefined;
    if (!token) {
      throw new UnauthorizedException('Missing Pub/Sub push bearer token');
    }

    let payload;
    try {
      const ticket = await this.oauthClient.verifyIdToken({
        idToken: token,
        audience,
      });
      payload = ticket.getPayload();
    } catch (e: any) {
      this.logger.warn(
        `[GoogleWebhook] Push token verification failed: ${e?.message}`,
      );
      throw new UnauthorizedException('Invalid Pub/Sub push token');
    }

    if (payload?.iss !== 'https://accounts.google.com') {
      throw new UnauthorizedException('Unexpected token issuer');
    }
    if (payload.email_verified !== true) {
      throw new UnauthorizedException('Push token email not verified');
    }

    const expectedEmail = this.config.get<string>(
      'GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT',
    );
    if (expectedEmail && payload.email !== expectedEmail) {
      throw new UnauthorizedException('Unexpected push token principal');
    }
  }

  /** Decodes the Pub/Sub push envelope's base64 data field. */
  decodeEnvelope(pubsubMessageData: string): GoogleDeveloperNotification {
    return JSON.parse(
      Buffer.from(pubsubMessageData, 'base64').toString('utf8'),
    );
  }

  async handleNotification(
    notification: GoogleDeveloperNotification,
  ): Promise<void> {
    const sub = notification.subscriptionNotification;
    if (!sub) {
      // One-time-product and test notifications also arrive on this
      // topic — nothing to do with a subscription lifecycle here.
      this.logger.debug(
        '[GoogleWebhook] Non-subscription notification, skipping',
      );
      return;
    }

    const typeName =
      GoogleNotificationType[sub.notificationType] ??
      `UNKNOWN(${sub.notificationType})`;
    this.logger.log(`[GoogleWebhook] Event: ${typeName}`);

    const existing = await this.subscriptions.getByGooglePurchaseToken(
      sub.purchaseToken,
    );
    if (!existing) {
      // Either the initial purchase never went through
      // confirmPurchase(), or this is a notification for a different
      // app/environment sharing the same Pub/Sub topic. Not an error —
      // Pub/Sub retries on non-2xx, and a retry would not fix this.
      this.logger.warn(
        `[GoogleWebhook] ${typeName} — no subscription found for purchaseToken`,
      );
      return;
    }

    const companyId = existing.companyId;

    // SUBSCRIPTION_PURCHASED is handled by GoogleSubscriptionPaymentService.
    // confirmPurchase() directly when the client confirms — this arrives
    // redundantly as reconciliation, same as Apple's SUBSCRIBED case.
    // Every other type re-fetches current state and acts on it, since
    // the notification itself carries no state.
    if (
      sub.notificationType === GoogleNotificationType.SUBSCRIPTION_PURCHASED
    ) {
      this.logger.debug(
        `[GoogleWebhook] SUBSCRIPTION_PURCHASED — company ${companyId}, likely already handled by confirmPurchase()`,
      );
      return;
    }

    const purchase = await this.googleIap.getPurchase(sub.purchaseToken);

    switch (sub.notificationType) {
      case GoogleNotificationType.SUBSCRIPTION_RENEWED:
      case GoogleNotificationType.SUBSCRIPTION_RECOVERED:
      case GoogleNotificationType.SUBSCRIPTION_RESTARTED: {
        await this.subscriptions.renew(companyId, {
          periodEnd: purchase.expiryTime,
        });
        const renewed = await this.subscriptions.getByCompany(companyId);
        if (renewed) {
          await this.topUpPlanCredits(
            companyId,
            renewed.planId,
            renewed.billingCycle,
          );
        }
        this.logger.log(
          `[GoogleWebhook] Renewed subscription for company ${companyId}`,
        );
        break;
      }

      case GoogleNotificationType.SUBSCRIPTION_ON_HOLD:
      case GoogleNotificationType.SUBSCRIPTION_IN_GRACE_PERIOD:
        // Billing retry in progress — entitled until Google actually
        // revokes access, so mark past_due rather than cancel/expire.
        // Matches Apple's DID_FAIL_TO_RENEW handling.
        await this.subscriptions.markPastDue(companyId);
        this.logger.log(`[GoogleWebhook] Marked past_due: ${companyId}`);
        break;

      case GoogleNotificationType.SUBSCRIPTION_EXPIRED:
        await this.subscriptions.markExpired(companyId);
        this.logger.log(`[GoogleWebhook] Marked expired: ${companyId}`);
        break;

      case GoogleNotificationType.SUBSCRIPTION_REVOKED:
        // Access revoked before the period ended (e.g. a refund via
        // Play Console/support) — matches Apple's REFUND: no clawback
        // of credits already granted for the period.
        await this.subscriptions.cancel(companyId, 'Revoked via Google Play');
        this.logger.log(`[GoogleWebhook] Cancelled (revoked): ${companyId}`);
        break;

      case GoogleNotificationType.SUBSCRIPTION_CANCELED:
        // Auto-renew turned off but still entitled until the current
        // period ends — do NOT cancel immediately. Matches Apple's
        // DID_CHANGE_RENEWAL_STATUS (AUTO_RENEW_DISABLED); the natural
        // SUBSCRIPTION_EXPIRED notification handles it when the period
        // actually runs out. Re-fetched state above confirms this isn't
        // also already expired before treating it as a no-op.
        if (purchase.subscriptionState === 'SUBSCRIPTION_STATE_EXPIRED') {
          await this.subscriptions.markExpired(companyId);
          this.logger.log(
            `[GoogleWebhook] Marked expired (canceled+lapsed): ${companyId}`,
          );
        } else {
          this.logger.debug(
            `[GoogleWebhook] SUBSCRIPTION_CANCELED — company ${companyId}, still entitled until period end, no state change`,
          );
        }
        break;

      case GoogleNotificationType.SUBSCRIPTION_PAUSED:
        // No Paystack/Apple-side concept of "paused" today — Google
        // pauses stop billing but the user loses entitlement
        // immediately (unlike a grace period), so this is closer to
        // past_due than to a full cancel: recoverable without a new
        // purchase if the user resumes.
        await this.subscriptions.markPastDue(companyId);
        this.logger.log(
          `[GoogleWebhook] Paused, marked past_due: ${companyId}`,
        );
        break;

      case GoogleNotificationType.SUBSCRIPTION_DEFERRED:
        // Recurrence date pushed out — no entitlement change, nothing
        // to do beyond visibility. Matches Apple's PRICE_INCREASE case.
        this.logger.debug(
          `[GoogleWebhook] SUBSCRIPTION_DEFERRED — company ${companyId}`,
        );
        break;

      default:
        this.logger.debug(
          `[GoogleWebhook] Unhandled notification type: ${sub.notificationType}`,
        );
    }
  }

  private async topUpPlanCredits(
    companyId: string,
    planId: string,
    billingCycle: BillingCycle,
  ): Promise<void> {
    const plan = await this.plans.getById(planId).catch(() => null);
    if (!plan) return;

    const creditsGranted = creditsForCycle(plan, billingCycle);
    if (creditsGranted === 0) return;

    await this.credits.topUp(
      companyId,
      creditsGranted,
      'email',
      `Plan credits — ${plan.name}`,
    );

    this.logger.log(
      `[GoogleWebhook] Topped up ${creditsGranted} credits for company ${companyId} — plan: ${plan.name}`,
    );
  }
}
