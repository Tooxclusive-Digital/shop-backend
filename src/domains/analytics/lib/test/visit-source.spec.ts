/// <reference types="jest" />
import { visitSource } from '../visit-source';

const from = (path: string, referrer = '', host = 'shop.example') =>
  visitSource({ path, referrer, host });

describe('visitSource', () => {
  it.each([
    // The case that started this: a paid WhatsApp ad sends no referrer.
    [
      '/collections/beds?utm_medium=paid&utm_source=wa&utm_id=1&fbclid=x',
      '',
      'WhatsApp ad',
    ],
    [
      '/collections/beds?fbclid=x&utm_medium=paid&utm_source=ig',
      'https://l.instagram.com/',
      'Instagram ad',
    ],
    ['/?utm_source=fb&utm_medium=paid_social', '', 'Facebook ad'],
    ['/?utm_source=an&utm_medium=paid', '', 'Facebook ad'],
    ['/shop?gclid=abc', 'https://www.google.com/', 'Google ad'],
    ['/shop?utm_source=google&wbraid=abc', '', 'Google ad'],
    ['/?utm_source=google&utm_medium=cpc', '', 'Google ad'],
    ['/?ttclid=abc', '', 'TikTok ad'],
  ])('names an ad: %s', (path, referrer, name) => {
    expect(from(path, referrer)).toBe(name);
  });

  it.each([
    [
      '/?utm_source=ig&utm_medium=social&utm_content=link_in_bio&fbclid=x',
      '',
      'Instagram',
    ],
    ['/?utm_source=wa', '', 'WhatsApp'],
    ['/a?utm_source=google&utm_medium=product_sync', '', 'Google'],
    ['/a?srsltid=abc', '', 'Google'],
    ['/a?igsh=abc', '', 'Instagram'],
    ['/a?fbclid=abc', '', 'Facebook or Instagram'],
    ['/a?utm_source=chatgpt.com', '', 'ChatGPT'],
    ['/a?utm_source=salescenta&utm_medium=email&utm_campaign=1', '', 'Email'],
    ['/a?utm_source=anything&utm_medium=email', '', 'Email'],
    ['/a?utm_source=lagos-fair', '', 'lagos-fair'],
  ])('reads a link that is not an ad: %s', (path, referrer, name) => {
    expect(from(path, referrer)).toBe(name);
  });

  it.each([
    ['https://www.google.com/', 'Google'],
    ['https://www.google.com.ng/', 'Google'],
    ['android-app://com.google.android.googlequicksearchbox/', 'Google'],
    ['https://mail.google.com/', 'Email'],
    ['android-app://com.google.android.gm/', 'Email'],
    ['https://gemini.google.com/', 'Gemini'],
    ['https://www.bing.com/', 'Other search'],
    ['https://duckduckgo.com/', 'Other search'],
    ['https://l.instagram.com/', 'Instagram'],
    ['https://lm.facebook.com/', 'Facebook'],
    ['https://l.wl.co/', 'WhatsApp'],
    ['https://t.co/abc', 'X (Twitter)'],
    ['https://www.some-blog.com/post', 'some-blog.com'],
  ])('names the page that sent the visit: %s', (referrer, name) => {
    expect(from('/', referrer)).toBe(name);
  });

  it.each([
    [''],
    ['   '],
    ['not a link'],
    // Already on the shop, or on the way back from paying or signing in.
    ['https://shop.example/cart'],
    ['https://www.shop.example/'],
    ['https://checkout.paystack.com/abc'],
    ['https://accounts.google.com/'],
  ])('is Direct when nothing sent the visit: %p', (referrer) => {
    expect(from('/', referrer)).toBe('Direct');
  });

  it('is not fooled by a name that only contains another', () => {
    expect(from('/', 'https://notgoogle.com/')).toBe('notgoogle.com');
    expect(from('/', 'https://netflix.com/')).toBe('netflix.com');
    expect(from('/?utm_source=wax&utm_medium=social')).toBe('wax');
    expect(from('/?utm_source=ig&utm_medium=unpaid')).toBe('Instagram');
  });

  it('ignores a label that is not words', () => {
    expect(from('/?utm_source=%3Cscript%3E')).toBe('Direct');
    expect(from(`/?utm_source=${'a'.repeat(60)}`)).toBe('Direct');
  });

  it('copes with nothing at all', () => {
    expect(visitSource({})).toBe('Direct');
    expect(visitSource({ path: '/?%E0%A4%A', referrer: null })).toBe('Direct');
  });
});
