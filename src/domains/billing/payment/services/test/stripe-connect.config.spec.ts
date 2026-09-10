import { calculateApplicationFeeMinor } from '../stripe-connect.config';

const opts = { feeBps: 250, feeFloorMinor: 30 };

describe('calculateApplicationFeeMinor', () => {
  it('takes 2.5% on an ordinary basket', () => {
    expect(calculateApplicationFeeMinor(10_000, opts)).toBe(250); // £100 -> £2.50
    expect(calculateApplicationFeeMinor(5_000, opts)).toBe(125); // £50 -> £1.25
  });

  it('applies the floor on small baskets, where a flat percentage would be loss-making', () => {
    // £10 at 2.5% is 25p — below the 30p floor, and below what Stripe's own
    // fixed component costs us.
    expect(calculateApplicationFeeMinor(1_000, opts)).toBe(30);
    expect(calculateApplicationFeeMinor(500, opts)).toBe(30);
  });

  it('switches from floor to percentage at the crossover point', () => {
    // 2.5% of £12 is exactly 30p — the floor and the percentage agree here.
    expect(calculateApplicationFeeMinor(1_200, opts)).toBe(30);
    expect(calculateApplicationFeeMinor(1_300, opts)).toBe(33);
  });

  it('never charges more than the transaction itself', () => {
    // A 20p sale can't owe a 30p fee — Stripe rejects a fee above the amount.
    expect(calculateApplicationFeeMinor(20, opts)).toBe(20);
    expect(calculateApplicationFeeMinor(1, opts)).toBe(1);
  });

  it('returns zero for non-positive or malformed amounts', () => {
    expect(calculateApplicationFeeMinor(0, opts)).toBe(0);
    expect(calculateApplicationFeeMinor(-500, opts)).toBe(0);
    expect(calculateApplicationFeeMinor(Number.NaN, opts)).toBe(0);
  });

  it('rounds to whole minor units', () => {
    // 2.5% of 333 is 8.325 — Stripe only accepts integers.
    const fee = calculateApplicationFeeMinor(333, opts);
    expect(Number.isInteger(fee)).toBe(true);
  });
});
