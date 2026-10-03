import { orderPaymentReference } from '../paystack.service';

describe('orderPaymentReference', () => {
  const orderId = '01a100aa-0aba-7744-aaf8-d7d55cac541b';

  it("adds the random tail of the order's UUIDv7 id", () => {
    expect(orderPaymentReference('ORD-000169', orderId)).toBe(
      'ORD-000169-d7d55cac541b',
    );
  });

  it('gives two stores with the same order number different references', () => {
    const other = '01a100aa-0aba-7744-9f31-0c2e6b1a7d40';
    expect(orderPaymentReference('ORD-000169', orderId)).not.toBe(
      orderPaymentReference('ORD-000169', other),
    );
  });

  it('is the same every time for the same order', () => {
    const once = orderPaymentReference('ORD-000169', orderId);
    expect(orderPaymentReference('ORD-000169', orderId)).toBe(once);
    expect(orderPaymentReference(once, orderId)).toBe(once);
  });

  it('only uses characters Paystack accepts, and stays short', () => {
    const ref = orderPaymentReference('ORD-000169', `${orderId}<script>`);
    expect(ref).toMatch(/^[A-Za-z0-9.=-]+$/);
    expect(
      orderPaymentReference('X'.repeat(32), orderId).length,
    ).toBeLessThanOrEqual(45);
  });

  it('leaves the reference alone without an order id', () => {
    expect(orderPaymentReference('ORD-000169', undefined)).toBe('ORD-000169');
    expect(orderPaymentReference('ORD-000169', 42)).toBe('ORD-000169');
    expect(orderPaymentReference('ORD-000169', '')).toBe('ORD-000169');
  });
});
