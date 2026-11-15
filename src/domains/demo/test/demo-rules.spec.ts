/// <reference types="jest" />
import { demoLockFor, isDemoAddress } from '../demo-rules';

describe('demoLockFor', () => {
  it.each([
    ['POST', '/api/subscriptions/initiate'],
    ['POST', '/api/billing/bank-accounts'],
    ['POST', '/api/auth/invite'],
    ['PATCH', '/api/auth/edit-user-role/u1'],
    ['DELETE', '/api/auth/account'],
    ['PATCH', '/api/auth/profile'],
    ['POST', '/api/api-keys'],
    ['POST', '/api/stores'],
    ['DELETE', '/api/stores/s1'],
    ['PATCH', '/api/stores/s1/domains'],
    ['POST', '/api/integrations/zoho/admin'],
    ['POST', '/api/campaigns/c1/send'],
    ['POST', '/api/payments/admin/stores/paystack-subaccount'],
    ['POST', '/api/account/support-access/g1/revoke'],
  ])('locks %s %s', (method, path) => {
    expect(demoLockFor(method, path)).not.toBeNull();
  });

  it.each([
    ['GET', '/api/subscriptions/me'],
    ['GET', '/api/billing/bank-accounts'],
    ['POST', '/api/orders/manual'],
    ['PATCH', '/api/products/p1'],
    ['PATCH', '/api/stores/s1'],
    ['POST', '/api/payment-links'],
    ['POST', '/api/auth/logout'],
    ['POST', '/api/campaigns'],
  ])('allows %s %s', (method, path) => {
    expect(demoLockFor(method, path)).toBeNull();
  });

  it('locks security settings but not the rest of company settings', () => {
    expect(
      demoLockFor('PATCH', '/api/company-settings', {
        key: 'security.two_factor_auth_required_for_admins',
        value: 'true',
      }),
    ).toEqual({ what: 'Security settings' });
    expect(
      demoLockFor('PATCH', '/api/company-settings', {
        key: 'checkout.charge_tax',
        value: 'true',
      }),
    ).toBeNull();
  });

  it('ignores the query string', () => {
    expect(demoLockFor('POST', '/api/api-keys?x=1')).not.toBeNull();
  });
});

describe('isDemoAddress', () => {
  it.each([
    'demo@salescenta.com',
    'ada.okafor@example.com',
    '"Ada" <ada@example.com>',
    'x@shop.test',
    'x@mail.example.org',
    'orders@demo.salescenta.invalid',
  ])('treats %s as made up', (e) => expect(isDemoAddress(e)).toBe(true));

  it.each(['tyler@gmail.com', 'hello@salescenta.com', 'a@example.com.ng'])(
    'treats %s as real',
    (e) => expect(isDemoAddress(e)).toBe(false),
  );
});
