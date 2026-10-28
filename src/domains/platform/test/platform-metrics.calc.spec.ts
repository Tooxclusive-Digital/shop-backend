/// <reference types="jest" />
import { monthsBetween, mrrByMonth } from '../services/platform-metrics.calc';

const MONTHS = monthsBetween('2026-05', '2026-10');
const NOW = new Date('2026-10-28T12:00:00Z');

describe('monthsBetween', () => {
  it('includes both ends and crosses a year', () => {
    expect(monthsBetween('2025-11', '2026-02')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
  });
});

describe('mrrByMonth', () => {
  it('counts a subscription in each month it is paid for at month end', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 150_000,
          paidAt: null,
          periodStart: new Date('2026-08-31T00:00:00Z'),
          periodEnd: new Date('2026-09-30T00:00:00Z'),
        },
        {
          companyId: 'a',
          amountNgn: 150_000,
          paidAt: null,
          periodStart: new Date('2026-09-30T00:00:00Z'),
          periodEnd: new Date('2026-10-31T00:00:00Z'),
        },
      ],
      MONTHS,
      NOW,
    );
    expect([mrr['2026-07'], mrr['2026-08'], mrr['2026-09']]).toEqual([
      0, 150_000, 150_000,
    ]);
  });

  it('counts a subscription that started today in the current month', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 7_140,
          paidAt: new Date('2026-10-28T09:00:00Z'),
          periodStart: new Date('2026-10-28T09:00:00Z'),
          periodEnd: new Date('2026-11-28T09:00:00Z'),
        },
      ],
      MONTHS,
      NOW,
    );
    expect(mrr['2026-10']).toBe(7_140);
  });

  it('counts a quarterly payment at a third a month', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 30_000,
          paidAt: new Date('2026-06-01T00:00:00Z'),
          periodStart: new Date('2026-06-01T00:00:00Z'),
          periodEnd: new Date('2026-09-01T00:00:00Z'),
        },
      ],
      MONTHS,
      NOW,
    );
    expect([
      mrr['2026-06'],
      mrr['2026-07'],
      mrr['2026-08'],
      mrr['2026-09'],
    ]).toEqual([10_000, 10_000, 10_000, 0]);
  });

  it('treats a payment with no period as one calendar month', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 35_000,
          paidAt: new Date('2026-08-08T00:00:00Z'),
          periodStart: null,
          periodEnd: null,
        },
      ],
      MONTHS,
      NOW,
    );
    expect(mrr['2026-08']).toBe(35_000);
    expect(mrr['2026-09']).toBe(0);
  });

  it('counts a merchant once when a new payment starts before the last ends', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 150_000,
          paidAt: new Date('2026-08-01T00:00:00Z'),
          periodStart: null,
          periodEnd: null,
        },
        {
          companyId: 'a',
          amountNgn: 355_556,
          paidAt: null,
          periodStart: new Date('2026-08-31T00:00:00Z'),
          periodEnd: new Date('2026-09-30T00:00:00Z'),
        },
        {
          companyId: 'b',
          amountNgn: 35_000,
          paidAt: new Date('2026-08-08T00:00:00Z'),
          periodStart: null,
          periodEnd: null,
        },
      ],
      MONTHS,
      NOW,
    );
    expect(mrr['2026-08']).toBe(355_556 + 35_000);
  });

  it('keeps a monthly payer counted at the end of a 31-day month', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 150_000,
          paidAt: new Date('2026-07-01T00:00:00Z'),
          periodStart: null,
          periodEnd: null,
        },
      ],
      MONTHS,
      NOW,
    );
    expect(mrr['2026-07']).toBe(150_000);
  });

  it('ignores free renewals and payments with no date', () => {
    const mrr = mrrByMonth(
      [
        {
          companyId: 'a',
          amountNgn: 0,
          paidAt: new Date('2026-10-02T00:00:00Z'),
          periodStart: null,
          periodEnd: null,
        },
        {
          companyId: 'a',
          amountNgn: 50_000,
          paidAt: null,
          periodStart: null,
          periodEnd: null,
        },
      ],
      MONTHS,
      NOW,
    );
    expect(Object.values(mrr).every((v) => v === 0)).toBe(true);
  });
});
