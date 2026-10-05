import { BadRequestException } from '@nestjs/common';
import { assertStoreCurrencyUnchanged } from '../store-currency';

describe('assertStoreCurrencyUnchanged', () => {
  it('allows a save that leaves the currency out', () => {
    expect(() => assertStoreCurrencyUnchanged('NGN', undefined)).not.toThrow();
    expect(() => assertStoreCurrencyUnchanged('NGN', null)).not.toThrow();
  });

  it('allows a save that sends the same currency, in any case', () => {
    expect(() => assertStoreCurrencyUnchanged('NGN', 'NGN')).not.toThrow();
    expect(() => assertStoreCurrencyUnchanged('NGN', ' ngn ')).not.toThrow();
  });

  it('refuses a different currency', () => {
    expect(() => assertStoreCurrencyUnchanged('NGN', 'GBP')).toThrow(
      BadRequestException,
    );
  });
});
