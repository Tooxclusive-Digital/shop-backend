/// <reference types="jest" />
import { isAction, robotReason } from '../robots';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

describe('robotReason', () => {
  it.each([
    [IPHONE],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    ],
    // Instagram's and Facebook's own in-app browsers.
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.30.109 (iPhone14,5; iOS 18_1; en_GB; en)',
    ],
    [
      'Mozilla/5.0 (Linux; Android 13; TECNO KI5k Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.66.81;]',
    ],
    // A phone make, not a robot.
    [
      'Mozilla/5.0 (Linux; Android 11; CUBOT KINGKONG 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
    ],
    [
      'Mozilla/5.0 (Linux; U; Android 12; en-us; Infinix X6816 Build/SP1A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/115.0 Mobile Safari/537.36 PHX/15.2',
    ],
  ])('counts a person: %s', (userAgent) => {
    expect(robotReason({ userAgent, network: 29465 })).toBeNull();
  });

  it.each([
    [
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    ],
    [
      'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    ],
    [
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.0.0 Safari/537.36',
    ],
    ['Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'],
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    ],
    ['Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)'],
    [''],
    [undefined],
  ])('leaves out a crawler: %p', (userAgent) => {
    expect(robotReason({ userAgent })).toBe('crawler');
  });

  it('leaves out a browser driven by a program', () => {
    expect(robotReason({ userAgent: IPHONE, automated: true })).toBe(
      'automated',
    );
  });

  it("leaves out visits from a cloud company's servers", () => {
    expect(robotReason({ userAgent: IPHONE, network: 32934 })).toBe(
      'data centre',
    );
  });

  it('counts the visit when the network is not known', () => {
    expect(robotReason({ userAgent: IPHONE, network: null })).toBeNull();
  });

  it('knows a click from something that happens by itself', () => {
    expect(isAction('add_to_cart')).toBe(true);
    expect(isAction('page_view')).toBe(false);
    expect(isAction('announcement_view')).toBe(false);
  });
});
