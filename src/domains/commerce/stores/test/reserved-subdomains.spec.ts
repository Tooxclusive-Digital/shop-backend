import {
  isDemoCompanyDomain,
  isReservedDomain,
  reservedDomainMessage,
} from '../reserved-subdomains';

describe('isReservedDomain', () => {
  it("reserves SalesCenta's own names on its domain", () => {
    for (const host of [
      'app.salescenta.com',
      'API.salescenta.com',
      'demo.salescenta.com',
      'www.salescenta.com.',
      'salescenta.com',
    ]) {
      expect(isReservedDomain(host)).toBe(true);
    }
  });

  it('reserves addresses more than one level deep, which the wildcard never serves', () => {
    expect(isReservedDomain('shop.laura.salescenta.com')).toBe(true);
  });

  it("leaves merchants' names and custom domains free", () => {
    for (const host of [
      'laurabeauty.salescenta.com',
      'app-store.salescenta.com',
      'app.laurabeautyafrica.com',
      'notsalescenta.com',
      'demo.example.com',
    ]) {
      expect(isReservedDomain(host)).toBe(false);
    }
  });
});

describe('isDemoCompanyDomain', () => {
  it('is only the demo address on our own domain', () => {
    expect(isDemoCompanyDomain('demo.salescenta.com')).toBe(true);
    expect(isDemoCompanyDomain('Demo.salescenta.com.')).toBe(true);
    for (const host of [
      'app.salescenta.com',
      'salescenta.com',
      'my.demo.salescenta.com',
      'demo.example.com',
    ]) {
      expect(isDemoCompanyDomain(host)).toBe(false);
    }
  });
});

describe('reservedDomainMessage', () => {
  it('names the address', () => {
    expect(reservedDomainMessage(['app.salescenta.com'])).toContain(
      'app.salescenta.com',
    );
    expect(
      reservedDomainMessage(['app.salescenta.com', 'api.salescenta.com']),
    ).toContain('app.salescenta.com, api.salescenta.com');
  });
});
