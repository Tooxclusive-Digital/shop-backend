import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * Who an AI Assistant turn is for, signed by the backend and carried by
 * shop-ai on every tool call back here. Tools then read exactly what that
 * person could read when they asked: their company and store, with their
 * permissions. shop-ai can't change any of it, and neither can the model.
 */
export type TurnContext = {
  companyId: string;
  storeId: string;
  userId: string;
  channel: 'web' | 'mobile';
  permissions: string[];
  /** This turn, for the changes it proposes (assistant_actions). */
  turnId?: string;
  /** Expiry, epoch ms. */
  exp: number;
};

// A turn is at most a few model calls; five minutes is generous.
const TURN_TTL_MS = 5 * 60_000;

const sign = (payload: string, key: string) =>
  createHmac('sha256', key).update(payload).digest();

export function signTurnContext(
  ctx: Omit<TurnContext, 'exp'>,
  key: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...ctx, exp: now + TURN_TTL_MS }),
  ).toString('base64url');
  return `${payload}.${sign(payload, key).toString('base64url')}`;
}

/** The context, or null if it's missing, tampered with or expired. */
export function verifyTurnContext(
  token: string | undefined,
  key: string,
  now = Date.now(),
): TurnContext | null {
  if (!token) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = sign(payload, key);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  try {
    const ctx = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as TurnContext;
    if (typeof ctx.exp !== 'number' || ctx.exp < now) return null;
    if (!ctx.companyId || !ctx.storeId || !Array.isArray(ctx.permissions)) {
      return null;
    }
    return ctx;
  } catch {
    return null;
  }
}

/** Compares two secrets in constant time, whatever their lengths. */
export function sameSecret(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
