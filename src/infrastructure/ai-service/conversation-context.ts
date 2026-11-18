import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Who a sales agent (Temi) turn is for, signed by the backend and carried
 * by shop-ai on every tool call back here. Unlike the AI Assistant's turn
 * context there are no staff permissions: the agent talks to customers, so
 * its tools read only what the shop shows customers, plus the one
 * customer's own orders.
 */
export type ConversationContext = {
  kind: 'agent';
  companyId: string;
  storeId: string;
  conversationId: string;
  /** The customer in the conversation. Null is a guest. */
  customerId: string | null;
  /**
   * 'try' is the merchant testing the agent in the admin: nothing is
   * written that a real customer would see (no carts, no messages).
   */
  mode: 'try' | 'live';
  /**
   * The tools this turn may use (the cart tools only with checkout links),
   * checked again on every tool call. A context signed before this was
   * carried has none, and allows every tool, as it always did.
   */
  tools?: string[];
  /** Expiry, epoch ms. */
  exp: number;
};

// A turn is at most a few model calls; five minutes is generous.
const TTL_MS = 5 * 60_000;

// Signed under its own label, so an AI Assistant turn context can never be
// passed off as a conversation context, or the other way round.
const sign = (payload: string, key: string) =>
  createHmac('sha256', key).update(`agent.${payload}`).digest();

export function signConversationContext(
  ctx: Omit<ConversationContext, 'exp' | 'kind'>,
  key: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ ...ctx, kind: 'agent', exp: now + TTL_MS }),
  ).toString('base64url');
  return `${payload}.${sign(payload, key).toString('base64url')}`;
}

/** The context, or null if it's missing, tampered with or expired. */
export function verifyConversationContext(
  token: string | undefined,
  key: string,
  now = Date.now(),
): ConversationContext | null {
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
    ) as ConversationContext;
    if (ctx.kind !== 'agent') return null;
    if (typeof ctx.exp !== 'number' || ctx.exp < now) return null;
    if (!ctx.companyId || !ctx.storeId || !ctx.conversationId) return null;
    if (ctx.mode !== 'try' && ctx.mode !== 'live') return null;
    if (ctx.customerId !== null && typeof ctx.customerId !== 'string') {
      return null;
    }
    if (
      ctx.tools !== undefined &&
      (!Array.isArray(ctx.tools) ||
        ctx.tools.some((t) => typeof t !== 'string'))
    ) {
      return null;
    }
    return ctx;
  } catch {
    return null;
  }
}
