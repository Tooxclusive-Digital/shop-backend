import { BadRequestException } from '@nestjs/common';

/**
 * SalesCenta's own Stripe account, which takes international card payments
 * with SalesCenta as the seller (docs/sell-abroad/plan.md). The key lives in
 * env; merchants have no Stripe account of their own with us.
 */
export function getPlatformSecretKey(): string {
  const key = process.env.STRIPE_PLATFORM_SECRET_KEY;
  if (!key) {
    throw new BadRequestException(
      'Stripe is not configured on this server (STRIPE_PLATFORM_SECRET_KEY missing)',
    );
  }
  return key;
}
