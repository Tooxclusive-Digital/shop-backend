import {
  applyOrderPaymentsToInvoiceTx,
  describeAppliedOrderPayments,
  planOrderPaymentAllocations,
  UnappliedOrderPayment,
} from '../../order-payments-to-invoice';

const transfer: UnappliedOrderPayment = {
  id: 'p1',
  method: 'bank_transfer',
  unappliedMinor: 14_500_000,
  confirmedAt: new Date('2026-12-04T10:00:00Z'),
};

describe('planOrderPaymentAllocations', () => {
  it('applies a confirmed transfer that covers the invoice in full', () => {
    // A transfer confirmed on the order, its invoice issued later
    // for the same amount. The transfer pays it, so nothing is left to
    // record a second time.
    expect(planOrderPaymentAllocations([transfer], 14_500_000)).toEqual([
      { ...transfer, appliedMinor: 14_500_000 },
    ]);
  });

  it('takes payments oldest first, and only up to the balance', () => {
    const deposit = { ...transfer, id: 'dep', unappliedMinor: 5_000_000 };
    const rest = { ...transfer, id: 'rest', unappliedMinor: 9_500_000 };
    expect(
      planOrderPaymentAllocations([deposit, rest], 12_000_000).map((p) => [
        p.id,
        p.appliedMinor,
      ]),
    ).toEqual([
      ['dep', 5_000_000],
      ['rest', 7_000_000],
    ]);
  });

  it('applies nothing to a paid invoice, and skips spent payments', () => {
    expect(planOrderPaymentAllocations([transfer], 0)).toEqual([]);
    expect(
      planOrderPaymentAllocations(
        [
          { ...transfer, unappliedMinor: 0 },
          { ...transfer, id: 'p2' },
        ],
        1_000,
      ).map((p) => p.id),
    ).toEqual(['p2']);
  });
});

describe('describeAppliedOrderPayments', () => {
  it('names one payment by method, amount and day', () => {
    expect(
      describeAppliedOrderPayments(
        [{ ...transfer, appliedMinor: 14_500_000 }],
        'NGN',
      ),
    ).toBe('the bank transfer payment of ₦145,000.00 from 4 Dec 2026');
  });

  it('sums several', () => {
    expect(
      describeAppliedOrderPayments(
        [
          { ...transfer, appliedMinor: 5_000_000 },
          { ...transfer, id: 'p2', appliedMinor: 2_500_000 },
        ],
        'NGN',
      ),
    ).toBe('2 earlier payments on the order (₦75,000.00)');
  });
});

describe('applyOrderPaymentsToInvoiceTx', () => {
  // A stand-in transaction: raw SQL reads answer in order; writes are
  // recorded.
  const fakeTx = (reads: any[][]) => {
    const writes: { op: string; values?: any }[] = [];
    const chain = (op: string) => {
      const c: any = {
        values: (v: any) => {
          writes.push({ op, values: v });
          return c;
        },
        set: (v: any) => {
          writes.push({ op, values: v });
          return c;
        },
        where: () => c,
        execute: async () => [],
        then: (res: any) => Promise.resolve([]).then(res),
      };
      return c;
    };
    return {
      writes,
      execute: jest.fn(async () => ({ rows: reads.shift() ?? [] })),
      insert: () => chain('insert'),
      update: () => chain('update'),
    };
  };

  const issued = {
    id: 'inv',
    order_id: 'ord',
    type: 'invoice',
    status: 'issued',
    currency: 'NGN',
    number: 'INV-000101',
    total_minor: 14_500_000,
    paid_minor: 0,
  };

  it('pays an issued invoice from the order payment and marks it paid', async () => {
    const tx = fakeTx([
      [issued],
      [
        {
          id: 'p1',
          method: 'bank_transfer',
          confirmed_at: '2026-12-04T10:00:00Z',
          unapplied_minor: 14_500_000,
        },
      ],
    ]);
    const r = await applyOrderPaymentsToInvoiceTx(tx, {
      companyId: 'co',
      invoiceId: 'inv',
      userId: 'u',
    });
    expect(r.appliedMinor).toBe(14_500_000);
    expect(tx.writes[0]).toEqual({
      op: 'insert',
      values: expect.objectContaining({
        paymentId: 'p1',
        invoiceId: 'inv',
        status: 'applied',
        amountMinor: 14_500_000,
      }),
    });
    expect(tx.writes).toContainEqual({
      op: 'update',
      values: expect.objectContaining({
        paidMinor: 14_500_000,
        balanceMinor: 0,
        status: 'paid',
      }),
    });
  });

  // ₦104,500 paid on a ₦100,000 order, the ₦4,500 kept as store credit, and
  // the order then grows: the ₦4,500 is the customer's, not the order's.
  it('leaves out money already kept as store credit', async () => {
    const grown = {
      ...issued,
      status: 'partially_paid',
      total_minor: 12_000_000,
      paid_minor: 10_000_000,
    };
    const extra = {
      id: 'p1',
      method: 'bank_transfer',
      confirmed_at: '2026-12-04T10:00:00Z',
      unapplied_minor: 450_000,
    };
    const apply = (tx: any) =>
      applyOrderPaymentsToInvoiceTx(tx, { companyId: 'co', invoiceId: 'inv' });

    const kept = fakeTx([[grown], [extra], [{ kept_minor: '450000' }]]);
    expect((await apply(kept)).appliedMinor).toBe(0);
    expect(kept.writes).toEqual([]);

    // A later payment on the order still counts in full.
    const later = { ...extra, id: 'p2', unapplied_minor: 1_000_000 };
    const paidMore = fakeTx([
      [grown],
      [extra, later],
      [{ kept_minor: '450000' }],
    ]);
    expect((await apply(paidMore)).appliedMinor).toBe(1_000_000);
  });

  it('leaves drafts, void invoices and credit notes alone', async () => {
    for (const inv of [
      { ...issued, status: 'draft' },
      { ...issued, status: 'void' },
      { ...issued, type: 'credit_note' },
      { ...issued, order_id: null },
    ]) {
      const tx = fakeTx([[inv]]);
      const r = await applyOrderPaymentsToInvoiceTx(tx, {
        companyId: 'co',
        invoiceId: 'inv',
      });
      expect(r.appliedMinor).toBe(0);
      expect(tx.writes).toEqual([]);
      expect(tx.execute).toHaveBeenCalledTimes(1);
    }
  });
});
