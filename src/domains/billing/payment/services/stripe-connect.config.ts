import { BadRequestException } from '@nestjs/common';

/**
 * Platform-level Stripe Connect configuration.
 *
 * Under Connect the merchant never supplies API keys — every charge is made
 * with the *platform's* secret key, naming the merchant's connected account.
 * So unlike the old per-store key model, these live in env, not in the
 * payment_methods config blob.
 */

export const STRIPE_CONNECT_DEFAULT_FEE_BPS = 250; // 2.5%
export const STRIPE_CONNECT_DEFAULT_FEE_FLOOR_MINOR = 30; // 30p / 30c

export function getPlatformSecretKey(): string {
  const key = process.env.STRIPE_PLATFORM_SECRET_KEY;
  if (!key) {
    throw new BadRequestException(
      'Stripe Connect is not configured on this server (STRIPE_PLATFORM_SECRET_KEY missing)',
    );
  }
  return key;
}

export function getPlatformPublishableKey(): string | null {
  return process.env.STRIPE_PLATFORM_PUBLISHABLE_KEY ?? null;
}

export function getConnectWebhookSecret(): string {
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!secret) {
    throw new BadRequestException(
      'Stripe Connect webhook secret is not configured (STRIPE_CONNECT_WEBHOOK_SECRET missing)',
    );
  }
  return secret;
}

/**
 * Separate from the classic Connect webhook secret above — Accounts v2
 * "thin" events are delivered through Stripe's newer event-destination
 * system, which issues its own signing secret when you register an event
 * destination for "v2.core.account[...]" event types (Stripe Dashboard >
 * Developers > Webhooks > Add destination). Needs its own env var since
 * the two secrets are genuinely different values from Stripe.
 */
export function getConnectThinEventSecret(): string {
  const secret = process.env.STRIPE_CONNECT_THIN_EVENT_SECRET;
  if (!secret) {
    throw new BadRequestException(
      'Stripe Connect thin-event secret is not configured (STRIPE_CONNECT_THIN_EVENT_SECRET missing)',
    );
  }
  return secret;
}

function readIntEnv(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  // A malformed fee env is worse than a missing one — silently falling back
  // would quietly charge the wrong rate on every transaction — but throwing
  // at call time would break checkout, so clamp to the default and shout.
  if (!Number.isFinite(parsed) || parsed < 0) {
    console.error(
      `[stripe-connect] ${name} is not a valid non-negative number ("${raw}") — falling back to ${fallback}`,
    );
    return fallback;
  }
  return Math.round(parsed);
}

export function getFeeBps() {
  return readIntEnv('STRIPE_PLATFORM_FEE_BPS', STRIPE_CONNECT_DEFAULT_FEE_BPS);
}

export function getFeeFloorMinor() {
  return readIntEnv(
    'STRIPE_PLATFORM_FEE_FLOOR_MINOR',
    STRIPE_CONNECT_DEFAULT_FEE_FLOOR_MINOR,
  );
}

/**
 * The platform's cut, in the currency's minor unit.
 *
 * 2.5% of the sale, but never less than the floor. The floor exists because
 * Stripe's own fee has a fixed component (~20p on UK cards) that the merchant
 * pays via `on_behalf_of` — on an all-in 2.5% model a small basket would
 * otherwise leave the platform earning less than it costs to process, and
 * below ~£20 the flat percentage goes negative outright.
 *
 * Capped at the transaction amount so a sub-floor sale can never produce a
 * fee larger than the payment itself (Stripe rejects that outright).
 */
export function calculateApplicationFeeMinor(
  amountMinor: number,
  opts?: { feeBps?: number; feeFloorMinor?: number },
): number {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) return 0;

  const bps = opts?.feeBps ?? getFeeBps();
  const floor = opts?.feeFloorMinor ?? getFeeFloorMinor();

  const percentage = Math.round((amountMinor * bps) / 10_000);
  const fee = Math.max(percentage, floor);

  return Math.min(fee, Math.floor(amountMinor));
}
