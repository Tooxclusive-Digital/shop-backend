import { secretKey } from 'src/infrastructure/crypto/secret-box';

/** Meta's Graph API, at the version this was written against. */
export const GRAPH = 'https://graph.facebook.com/v27.0';

/** What a server needs to send and receive Instagram messages. */
export const INSTAGRAM_NEEDS = [
  'META_APP_ID',
  'META_APP_SECRET',
  'MESSAGING_TOKEN_KEY',
] as const;

/** And to connect an account. */
const CONNECT_NEEDS = [
  ...INSTAGRAM_NEEDS,
  'META_INSTAGRAM_CONFIG_ID',
  'META_INSTAGRAM_REDIRECT_URI',
] as const;

type Env = NodeJS.ProcessEnv;

const missingOf = (names: readonly string[], env: Env) =>
  names.filter((k) =>
    k === 'MESSAGING_TOKEN_KEY' ? !secretKey(env[k]) : !env[k]?.trim(),
  );

/** The variables this server lacks for messages; empty when it has them. */
export const instagramMissing = (env: Env = process.env) =>
  missingOf(INSTAGRAM_NEEDS, env);

export const canConnectHere = (env: Env = process.env) =>
  missingOf(CONNECT_NEEDS, env).length === 0;

/**
 * Whether this company may connect Instagram. Until Meta's App Review
 * passes, only accounts with a role on our Meta app can, so everyone
 * else's sign-in would fail: INSTAGRAM_PILOT_COMPANIES lists the company
 * ids that see it, or is "*" for everyone. Unset is nobody.
 */
export function inInstagramPilot(companyId: string, env: Env = process.env) {
  const list = (env.INSTAGRAM_PILOT_COMPANIES ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return list.includes('*') || list.includes(companyId);
}

export function metaApp(env: Env = process.env) {
  return {
    id: env.META_APP_ID?.trim() ?? '',
    secret: env.META_APP_SECRET?.trim() ?? '',
    configId: env.META_INSTAGRAM_CONFIG_ID?.trim() ?? '',
    redirectUri: env.META_INSTAGRAM_REDIRECT_URI?.trim() ?? '',
  };
}

/** The key access tokens are encrypted with. */
export function tokenKey(env: Env = process.env): Buffer {
  const key = secretKey(env.MESSAGING_TOKEN_KEY);
  if (!key) {
    throw new Error('MESSAGING_TOKEN_KEY is not set to 32 bytes of base64');
  }
  return key;
}
