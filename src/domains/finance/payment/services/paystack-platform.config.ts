import { BadRequestException } from '@nestjs/common';

/**
 * Platform-level Paystack configuration, used for merchants who transact
 * under *our* integration via a subaccount rather than supplying their own
 * API keys.
 *
 * Enterprise merchants are the exception and keep their own keys — see
 * PaystackService.getSecretKey. Everyone else (including trials) settles
 * through a subaccount, which is what lets us own the single webhook URL
 * Paystack allows per account instead of asking each merchant to configure
 * one in their own dashboard.
 */

// Our share of each transaction, as a percentage. Paystack's own fee is
// charged to the merchant separately, so a merchant pays roughly this plus
// Paystack's ~1.5%.
export const DEFAULT_PLATFORM_PERCENTAGE_CHARGE = 1;

export function getPlatformSecretKey(): string {
  const key = process.env.PAYSTACK_PLATFORM_SECRET_KEY;
  if (!key) {
    throw new BadRequestException(
      'Paystack subaccounts are not configured on this server (PAYSTACK_PLATFORM_SECRET_KEY missing)',
    );
  }
  return key;
}

export function getPlatformPublicKey(): string | null {
  return process.env.PAYSTACK_PLATFORM_PUBLIC_KEY ?? null;
}

/**
 * The percentage the platform takes from each transaction on a subaccount.
 *
 * Set at subaccount creation and overridable per transaction, so changing
 * this only affects subaccounts created afterwards — existing ones keep the
 * rate they were created with until explicitly updated.
 */
export function getPlatformPercentageCharge(): number {
  const raw = process.env.PAYSTACK_PLATFORM_PERCENTAGE_CHARGE;
  if (raw === undefined || raw === '') {
    return DEFAULT_PLATFORM_PERCENTAGE_CHARGE;
  }

  const parsed = Number(raw);
  // A malformed rate is worse than a missing one — silently defaulting would
  // quietly charge merchants the wrong percentage on every sale — but
  // throwing here would break checkout, so fall back loudly instead.
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    console.error(
      `[paystack-platform] PAYSTACK_PLATFORM_PERCENTAGE_CHARGE is not a valid percentage ("${raw}") — falling back to ${DEFAULT_PLATFORM_PERCENTAGE_CHARGE}`,
    );
    return DEFAULT_PLATFORM_PERCENTAGE_CHARGE;
  }

  return parsed;
}
