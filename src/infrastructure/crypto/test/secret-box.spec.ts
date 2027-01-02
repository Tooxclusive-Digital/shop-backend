import { randomBytes } from 'node:crypto';
import { open, seal, secretKey } from '../secret-box';

describe('secret-box', () => {
  const key = randomBytes(32);

  it('opens what it sealed, and never seals it the same way twice', () => {
    const a = seal('IGQVJ-token', key, 'instagram:1784');
    const b = seal('IGQVJ-token', key, 'instagram:1784');
    expect(a).not.toBe(b);
    expect(a).not.toContain('IGQVJ');
    expect(open(a, key, 'instagram:1784')).toBe('IGQVJ-token');
    expect(open(b, key, 'instagram:1784')).toBe('IGQVJ-token');
  });

  it("doesn't open with another key, for another account, or once changed", () => {
    const sealed = seal('token', key, 'instagram:1784');
    expect(() => open(sealed, randomBytes(32), 'instagram:1784')).toThrow();
    expect(() => open(sealed, key, 'instagram:9999')).toThrow();
    const [v, iv, tag, body] = sealed.split('.');
    const changed = Buffer.from(body, 'base64');
    changed[0] ^= 1;
    expect(() =>
      open(
        [v, iv, tag, changed.toString('base64')].join('.'),
        key,
        'instagram:1784',
      ),
    ).toThrow();
    expect(() => open('plain-token', key, 'instagram:1784')).toThrow();
  });

  it('takes only a 32-byte key', () => {
    expect(secretKey(key.toString('base64'))).toEqual(key);
    expect(secretKey(` ${key.toString('base64')}\n`)).toEqual(key);
    for (const bad of [
      undefined,
      '',
      'short',
      randomBytes(16).toString('base64'),
    ]) {
      expect(secretKey(bad)).toBeNull();
    }
  });
});
