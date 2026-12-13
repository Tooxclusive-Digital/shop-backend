import { randomInt } from 'crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { orders } from 'src/infrastructure/drizzle/schema';
import type { db as Db } from 'src/infrastructure/drizzle/types/drizzle';

/**
 * A shopper's tracking number (docs/deliveries/tracking.md): 8 characters
 * from A–Z without I, L and O, and 2–9, so nothing reads as another
 * character. 31^8 is about 850 billion, and the lookup is rate-limited, so
 * numbers can't be guessed the way order numbers can.
 */
export const TRACKING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TRACKING_CODE_LENGTH = 8;

export function newTrackingCode(): string {
  let code = '';
  for (let i = 0; i < TRACKING_CODE_LENGTH; i++) {
    code += TRACKING_ALPHABET[randomInt(TRACKING_ALPHABET.length)];
  }
  return code;
}

/** 7KQ4M9XP → 7KQ4-M9XP, as shoppers see it. */
export function formatTrackingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * What a shopper typed, as stored: case, spaces and the dash ignored.
 * Null when it can't be a tracking number.
 */
export function normalizeTrackingCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== TRACKING_CODE_LENGTH) return null;
  for (const ch of code) {
    if (!TRACKING_ALPHABET.includes(ch)) return null;
  }
  return code;
}

const isUniqueClash = (err: any) => (err?.code ?? err?.cause?.code) === '23505';

/**
 * The order's tracking number, made the first time anything asks: set
 * only while it's empty, so two callers at once get the same one. A clash
 * with another order's number tries a new one. Null if there's no order.
 */
export async function ensureTrackingCode(
  db: Db,
  companyId: string,
  orderId: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const [made] = await db
        .update(orders)
        .set({ trackingCode: newTrackingCode() })
        .where(
          and(
            eq(orders.companyId, companyId),
            eq(orders.id, orderId),
            isNull(orders.trackingCode),
          ),
        )
        .returning({ code: orders.trackingCode })
        .execute();
      if (made?.code) return made.code;
      const [existing] = await db
        .select({ code: orders.trackingCode })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .limit(1)
        .execute();
      return existing?.code ?? null;
    } catch (err) {
      if (!isUniqueClash(err)) throw err;
    }
  }
  throw new Error('Could not make a tracking number');
}
