import { newCartToken } from '../cart-token.service';

describe('newCartToken', () => {
  it('never repeats, even for carts started in the same instant', () => {
    // The old token had nothing random in it: two in the same second were
    // equal and the second cart failed on carts_guest_token_uniq.
    const tokens = new Set(Array.from({ length: 1000 }, () => newCartToken()));
    expect(tokens.size).toBe(1000);
  });

  it('is an opaque, URL-safe value, not a signed login token', () => {
    const token = newCartToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // A JWT has three dot-separated parts; this has none.
    expect(token.split('.')).toHaveLength(1);
  });
});
