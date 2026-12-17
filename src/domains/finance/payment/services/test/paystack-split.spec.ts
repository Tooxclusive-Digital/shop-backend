import { extractSplit } from '../paystack.service';

/**
 * Paystack's split fields only appear once a subaccount is involved, and the
 * shape varies with how the transaction was made. These pin the behaviour
 * that matters: a figure we can't determine stays null rather than becoming
 * a plausible-looking zero.
 */
describe('extractSplit', () => {
  it('reads the gateway fee from an ordinary non-split charge', () => {
    // Shape confirmed against a real charge.success payload: fees present,
    // fees_split null, no subaccount.
    const split = extractSplit({
      amount: 2000000,
      fees: 40000,
      fees_split: null,
      metadata: { settlementModel: 'merchant_key' },
    });

    expect(split.gatewayFeeMinor).toBe(40000);
    expect(split.settlementModel).toBe('merchant_key');
    // Nothing was split, so there is no platform cut to claim.
    expect(split.platformFeeMinor).toBeNull();
  });

  it('reads an itemised split when Paystack provides one', () => {
    const split = extractSplit({
      amount: 1000000,
      fees: 15000,
      fees_split: { integration: 10000, subaccount: 975000 },
      subaccount: { subaccount_code: 'ACCT_x' },
    });

    expect(split.platformFeeMinor).toBe(10000);
    expect(split.gatewayFeeMinor).toBe(15000);
    expect(split.merchantSettledMinor).toBe(975000);
    expect(split.settlementModel).toBe('subaccount');
  });

  it('derives the platform cut from the subaccount share when not itemised', () => {
    const split = extractSplit({
      amount: 1000000,
      fees: 15000,
      split: { subaccount: 975000 },
      subaccount: { subaccount_code: 'ACCT_x' },
    });

    // 1,000,000 - 975,000 merchant - 15,000 gateway = 10,000 ours
    expect(split.platformFeeMinor).toBe(10000);
    expect(split.merchantSettledMinor).toBe(975000);
  });

  it('leaves unknown figures null rather than guessing zero', () => {
    const split = extractSplit({ amount: 1000000 });

    expect(split.platformFeeMinor).toBeNull();
    expect(split.gatewayFeeMinor).toBeNull();
    expect(split.merchantSettledMinor).toBeNull();
  });

  it('prefers the recorded settlement model over inferring from the payload', () => {
    // A merchant who changed plan mid-flight must still be resolved the way
    // the transaction was actually created.
    const split = extractSplit({
      amount: 1000000,
      metadata: { settlementModel: 'merchant_key' },
      subaccount: { subaccount_code: 'ACCT_x' },
    });

    expect(split.settlementModel).toBe('merchant_key');
  });

  it('ignores non-numeric junk in numeric fields', () => {
    const split = extractSplit({ amount: 'lots', fees: null });

    expect(split.gatewayFeeMinor).toBeNull();
    expect(split.platformFeeMinor).toBeNull();
  });
});
