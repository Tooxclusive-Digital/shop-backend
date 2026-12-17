import {
  commissionMinor,
  releaseCutoff,
  runTotals,
  summarize,
  transferReferenceFor,
} from '../wallet-ledger';

describe('commissionMinor', () => {
  it('takes 1% of the sale', () => {
    // ₦170,000 → ₦1,700
    expect(commissionMinor(17_000_000)).toBe(170_000);
  });

  it('rounds to the nearest kobo and takes nothing from nothing', () => {
    expect(commissionMinor(150)).toBe(2);
    expect(commissionMinor(0)).toBe(0);
    expect(commissionMinor(-500)).toBe(0);
  });
});

describe('releaseCutoff', () => {
  it('is 14 days before now', () => {
    const now = new Date('2026-10-20T12:00:00.000Z');
    expect(releaseCutoff(now).toISOString()).toBe('2026-10-06T12:00:00.000Z');
  });
});

describe('transferReferenceFor', () => {
  it('fits Paystack: lowercase, at most 50 characters', () => {
    const ref = transferReferenceFor('01A100AA-0ABA-7744-AAF8-D7D55CAC541B');
    expect(ref).toBe('wallet-payout-01a100aa-0aba-7744-aaf8-d7d55cac541b');
    expect(ref.length).toBeLessThanOrEqual(50);
    expect(ref).toMatch(/^[a-z0-9_-]{16,50}$/);
  });
});

describe('summarize', () => {
  it('splits held, available, claimed by a payout, and paid', () => {
    expect(
      summarize([
        { status: 'held', amountMinor: 10_000, payoutId: null },
        { status: 'held', amountMinor: -100, payoutId: null },
        { status: 'available', amountMinor: 5_000, payoutId: null },
        { status: 'available', amountMinor: 2_000, payoutId: 'p1' },
        { status: 'paid', amountMinor: 7_000, payoutId: 'p0' },
      ]),
    ).toEqual({
      heldMinor: 9_900,
      availableMinor: 5_000,
      inPayoutMinor: 2_000,
      paidMinor: 7_000,
    });
  });
});

describe('runTotals', () => {
  it('nets sales, commission and refunds', () => {
    expect(
      runTotals([
        { id: '1', kind: 'sale', amountMinor: 17_000_000, paymentId: 'a' },
        { id: '2', kind: 'commission', amountMinor: -170_000, paymentId: 'a' },
        { id: '3', kind: 'sale', amountMinor: 5_000_000, paymentId: 'b' },
        { id: '4', kind: 'commission', amountMinor: -50_000, paymentId: 'b' },
        { id: '5', kind: 'refund', amountMinor: -1_000_000, paymentId: 'b' },
      ]),
    ).toEqual({
      salesMinor: 22_000_000,
      commissionMinor: 220_000,
      deductionsMinor: 1_000_000,
      netMinor: 20_780_000,
      itemCount: 2,
    });
  });
});
