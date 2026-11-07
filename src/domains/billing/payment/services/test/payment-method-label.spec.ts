/// <reference types="jest" />
import { paymentMethodEnum } from 'src/infrastructure/drizzle/schema/enum.schema';
import {
  customerPaymentMethodLabel,
  paymentMethodInSentence,
  paymentMethodLabel,
} from '../../payment-method-label';

describe('payment method labels', () => {
  it.each([...paymentMethodEnum.enumValues, 'card_manual', 'other'])(
    '%s never shows as it is stored',
    (method) => {
      for (const label of [
        paymentMethodLabel(method),
        paymentMethodInSentence(method),
        customerPaymentMethodLabel(method),
      ]) {
        expect(label).not.toContain('_');
      }
      expect(paymentMethodLabel(method)).not.toBe(method);
      expect(customerPaymentMethodLabel(method)).not.toBe(method);
    },
  );

  it.each([
    ['cash', 'cash'],
    ['pos', 'POS machine'],
    ['bank_transfer', 'bank transfer'],
  ])('reads naturally mid-sentence: %s', (method, wording) => {
    expect(paymentMethodInSentence(method)).toBe(wording);
  });

  it.each(['pos', 'gateway', 'manual', 'card_manual'])(
    'tells a customer %s was a card payment',
    (method) => {
      expect(customerPaymentMethodLabel(method)).toBe('Card');
    },
  );

  it('still reads properly for a method added later', () => {
    expect(paymentMethodLabel('mobile_money')).toBe('Mobile Money');
    expect(customerPaymentMethodLabel('mobile_money')).toBe('Mobile Money');
  });
});
