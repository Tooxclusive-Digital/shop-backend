import { isAllowedOrigin } from '../is-allowed-origin';
import {
  normalizeStoreDomain,
  setStoreDomainHosts,
} from '../store-domain-hosts';

describe('isAllowedOrigin', () => {
  const env = { ...process.env };

  beforeEach(() => {
    process.env.PRIMARY_DOMAIN = 'salescenta.com';
    process.env.EXTRA_ALLOWED_ORIGINS = '';
    process.env.ALLOW_LOCALHOST = 'false';
    setStoreDomainHosts([]);
  });

  afterAll(() => {
    process.env = env;
    setStoreDomainHosts([]);
  });

  it('allows the platform domain and its subdomains', () => {
    expect(isAllowedOrigin('https://admin.salescenta.com')).toBe(true);
    expect(isAllowedOrigin('https://salescenta.com')).toBe(true);
  });

  it("allows a store's own domain, with and without www", () => {
    setStoreDomainHosts(['lsahome.co', 'www.greysteed.com']);

    expect(isAllowedOrigin('https://lsahome.co')).toBe(true);
    expect(isAllowedOrigin('https://www.lsahome.co')).toBe(true);
    expect(isAllowedOrigin('https://greysteed.com')).toBe(true);
    expect(isAllowedOrigin('https://www.greysteed.com')).toBe(true);
  });

  it('does not allow other hosts that only look like a store domain', () => {
    setStoreDomainHosts(['lsahome.co']);

    expect(isAllowedOrigin('https://evil-lsahome.co')).toBe(false);
    expect(isAllowedOrigin('https://lsahome.co.evil.com')).toBe(false);
    expect(isAllowedOrigin('https://shop.lsahome.co')).toBe(false);
  });

  it('drops a domain once the list no longer has it', () => {
    setStoreDomainHosts(['serene.ng']);
    expect(isAllowedOrigin('https://serene.ng')).toBe(true);

    setStoreDomainHosts([]);
    expect(isAllowedOrigin('https://serene.ng')).toBe(false);
  });

  it('still honours EXTRA_ALLOWED_ORIGINS', () => {
    process.env.EXTRA_ALLOWED_ORIGINS = 'partner.example.com';
    expect(isAllowedOrigin('https://partner.example.com')).toBe(true);
  });

  it('rejects junk', () => {
    expect(isAllowedOrigin('not a url')).toBe(false);
  });
});

describe('normalizeStoreDomain', () => {
  it('reduces whatever was typed to the bare host', () => {
    expect(normalizeStoreDomain('https://WWW.Shop.com:443/path')).toBe(
      'shop.com',
    );
    expect(normalizeStoreDomain(' emiliaduncan.co.uk. ')).toBe(
      'emiliaduncan.co.uk',
    );
  });

  it('ignores values with no real host', () => {
    expect(normalizeStoreDomain('localhost')).toBeNull();
    expect(normalizeStoreDomain('')).toBeNull();
  });
});
