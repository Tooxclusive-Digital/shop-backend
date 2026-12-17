import { formatReceiptNumber, receiptStoreCode } from '../receipt-numbering';

describe('receiptStoreCode', () => {
  it('takes the first three letters, uppercased', () => {
    expect(receiptStoreCode('Lagos Island')).toBe('LAG');
    expect(receiptStoreCode('ikeja')).toBe('IKE');
  });

  it('skips spaces, digits and punctuation', () => {
    expect(receiptStoreCode('1st Avenue')).toBe('STA');
    expect(receiptStoreCode("Mo's Shop")).toBe('MOS');
    expect(receiptStoreCode('A B-C D')).toBe('ABC');
  });

  it('drops accents rather than the letter', () => {
    expect(receiptStoreCode('Ọjà Ikeja')).toBe('OJA');
    expect(receiptStoreCode('Café Lekki')).toBe('CAF');
  });

  it('keeps short names as-is and falls back when there are no letters', () => {
    expect(receiptStoreCode('Jo')).toBe('JO');
    expect(receiptStoreCode('123')).toBe('STR');
    expect(receiptStoreCode('')).toBe('STR');
  });
});

describe('formatReceiptNumber', () => {
  it('puts the store code between the prefix and the padded sequence', () => {
    expect(formatReceiptNumber('LAG', 1)).toBe('RCT-LAG-000001');
    expect(formatReceiptNumber('IKE', 1234567)).toBe('RCT-IKE-1234567');
  });
});
