import { versionedKey } from '../aws.service';

describe('versionedKey', () => {
  it('puts a version folder before the file name', () => {
    expect(
      versionedKey('company-1/invoices/i1/invoice__INV-0001.pdf', 'v1'),
    ).toBe('company-1/invoices/i1/v1/invoice__INV-0001.pdf');
  });

  it('gives a regenerated document a new address', () => {
    const key = 'company-1/quotes/q1/quote__QT-000003.pdf';
    expect(versionedKey(key, 'a')).not.toBe(versionedKey(key, 'b'));
  });

  it('keeps the file name people download', () => {
    expect(
      versionedKey('company-1/receipts/payments/p1/receipt.pdf').endsWith(
        '/receipt.pdf',
      ),
    ).toBe(true);
  });

  it('handles a key with no folder', () => {
    expect(versionedKey('receipt.pdf', 'v1')).toBe('v1/receipt.pdf');
  });
});
