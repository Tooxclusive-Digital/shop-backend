import { createHmac, randomInt, timingSafeEqual } from 'crypto';

/**
 * The 4-digit code the customer gives the rider. Only its keyed hash is
 * stored: with 10,000 possible codes a plain hash could be reversed by
 * anyone who can read the table, so it's keyed with the server's secret
 * and the delivery's id. Changing JWT_SECRET voids codes already sent;
 * Resend code makes a new one.
 */
export function newDeliveryCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, '0');
}

function secret() {
  return process.env.JWT_SECRET || 'delivery-code';
}

export function hashDeliveryCode(deliveryId: string, code: string): string {
  return createHmac('sha256', secret())
    .update(`delivery-code:${deliveryId}:${code}`)
    .digest('hex');
}

export function deliveryCodeMatches(
  deliveryId: string,
  code: string,
  hash: string | null | undefined,
): boolean {
  if (!hash) return false;
  const clean = (code ?? '').replace(/\D/g, '');
  if (clean.length !== 4) return false;
  const a = Buffer.from(hashDeliveryCode(deliveryId, clean), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
