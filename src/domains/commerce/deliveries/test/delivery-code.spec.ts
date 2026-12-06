/// <reference types="jest" />
import {
  deliveryCodeMatches,
  hashDeliveryCode,
  newDeliveryCode,
} from '../delivery-code';

describe('delivery code', () => {
  const id = '0193a1b2-0000-7000-8000-000000000001';

  it('is always four digits', () => {
    for (let i = 0; i < 200; i++) {
      expect(newDeliveryCode()).toMatch(/^\d{4}$/);
    }
  });

  it('matches only the code it was made from, for that delivery', () => {
    const hash = hashDeliveryCode(id, '0427');
    expect(deliveryCodeMatches(id, '0427', hash)).toBe(true);
    expect(deliveryCodeMatches(id, ' 0427 ', hash)).toBe(true);
    expect(deliveryCodeMatches(id, '0428', hash)).toBe(false);
    expect(deliveryCodeMatches(id, '427', hash)).toBe(false);
    expect(
      deliveryCodeMatches('0193a1b2-0000-7000-8000-000000000002', '0427', hash),
    ).toBe(false);
  });

  it('never matches without a code sent', () => {
    expect(deliveryCodeMatches(id, '0427', null)).toBe(false);
  });

  it("doesn't store the code itself", () => {
    expect(hashDeliveryCode(id, '0427')).not.toContain('0427');
  });
});
