import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** What goes to Meta and back with a sign-in, so the answer is ours. */
export type ConnectState = {
  companyId: string;
  storeId: string;
  userId: string;
};

const TTL_MS = 10 * 60_000;

// Signed under its own label, so nothing else signed with the same secret
// can stand in for it.
const sign = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(`instagram.connect.${payload}`).digest();

export function signState(
  state: ConnectState,
  secret: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({
      companyId: state.companyId,
      storeId: state.storeId,
      userId: state.userId,
      exp: now + TTL_MS,
      nonce: randomBytes(12).toString('hex'),
    }),
  ).toString('base64url');
  return `${payload}.${sign(payload, secret).toString('base64url')}`;
}

/** The state, or null if it's tampered with, or older than 10 minutes. */
export function readState(
  value: string | undefined,
  secret: string,
  now = Date.now(),
): ConnectState | null {
  const [payload, signature] = (value ?? '').split('.');
  if (!payload || !signature || !secret) return null;
  const expected = sign(payload, secret);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  try {
    const state = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as ConnectState & { exp: number };
    if (typeof state.exp !== 'number' || state.exp < now) return null;
    return {
      companyId: state.companyId,
      storeId: state.storeId,
      userId: state.userId,
    };
  } catch {
    return null;
  }
}
