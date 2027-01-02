import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypting a secret we have to be able to read back, like a merchant's
 * Instagram access token. AES-256-GCM: a value that was changed, or moved
 * to another row (`context` is checked too), doesn't open.
 *
 * Secrets we only compare (passwords, our own keys) are hashed instead.
 */
const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** The key from an environment variable (32 bytes, base64), or null. */
export function secretKey(value: string | undefined | null): Buffer | null {
  const key = Buffer.from((value ?? '').trim(), 'base64');
  return key.length === KEY_BYTES ? key : null;
}

export function seal(secret: string, key: Buffer, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), body]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64')))
    .join('.');
}

/** The secret. Throws when the key or the context is not the one used. */
export function open(sealed: string, key: Buffer, context: string): string {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || body === undefined) {
    throw new Error('Not a sealed secret');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64'),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(body, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
