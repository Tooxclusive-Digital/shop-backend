import { BadRequestException } from '@nestjs/common';

/**
 * Pricing rules for a shipping option — kept free of the database so the
 * same rules price the storefront's option list, the option the shopper
 * picks, and every re-price after the cart changes.
 *
 * Two independent pieces:
 *  - pricingMode picks the base price: the option's flat `price`, or the
 *    weight band the order's total weight falls into.
 *  - freeShippingThreshold, when set, overrides that base price with 0
 *    once the order's item total reaches it.
 */

export type ShippingPricingMode = 'flat' | 'weight';

export type ShippingOptionPricingFields = {
  price: string | number | null;
  pricingMode: ShippingPricingMode | string | null;
  freeShippingThreshold: string | number | null;
};

export type ShippingWeightTierRow = {
  id?: string;
  minWeightGrams: number;
  maxWeightGrams: number | null;
  amount: string | number;
  sortOrder?: number;
};

/**
 * What the admin sends: "up to N kg → price" bands. The lower bound of each
 * band is implied by the one before it, so there are no gaps or overlaps
 * for a merchant to get wrong. A null maxWeightKg is the "anything
 * heavier" band and has to be the last one.
 */
export type WeightTierInput = {
  maxWeightKg: number | string | null;
  amount: number | string;
};

export type ResolvedShippingPrice =
  | {
      available: true;
      /** What the shopper pays for this option. */
      price: string;
      /** The flat or weight-band price before the free-shipping check. */
      basePrice: string;
      freeByThreshold: boolean;
      /** The weight band that priced this order, when pricingMode is weight. */
      tierId: string | null;
    }
  | {
      // Weight mode with no band covering this order's weight (the
      // merchant capped their bands and the order is heavier) — the option
      // can't be offered for this order.
      available: false;
      reason: 'no_matching_weight_tier';
    };

const MAX_TIERS = 20;

function toNumber(v: unknown): number {
  if (v === null || v === undefined || v === '') return NaN;
  return Number(v);
}

export function toMoneyString(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * Validates the admin's bands and turns them into stored rows (grams,
 * inclusive bounds). Throws a BadRequestException with a merchant-readable
 * message on anything that wouldn't price predictably.
 */
export type NormalizedWeightTier = {
  minWeightGrams: number;
  maxWeightGrams: number | null;
  amount: string;
  sortOrder: number;
};

export function normalizeWeightTiers(
  input: WeightTierInput[],
): NormalizedWeightTier[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new BadRequestException(
      'Add at least one weight band to price this option by weight.',
    );
  }
  if (input.length > MAX_TIERS) {
    throw new BadRequestException(
      `A shipping option can have at most ${MAX_TIERS} weight bands.`,
    );
  }

  const parsed = input.map((t, i) => {
    const amount = toNumber(t.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException(
        `Weight band ${i + 1}: enter a price of 0 or more.`,
      );
    }

    const isCatchAll =
      t.maxWeightKg === null ||
      t.maxWeightKg === undefined ||
      t.maxWeightKg === '';
    if (isCatchAll) return { maxGrams: null as number | null, amount };

    const maxKg = toNumber(t.maxWeightKg);
    if (!Number.isFinite(maxKg) || maxKg <= 0) {
      throw new BadRequestException(
        `Weight band ${i + 1}: the "up to" weight must be more than 0 kg.`,
      );
    }
    return { maxGrams: Math.round(maxKg * 1000), amount };
  });

  const catchAlls = parsed.filter((t) => t.maxGrams === null);
  if (catchAlls.length > 1) {
    throw new BadRequestException(
      'Only one weight band can cover "anything heavier".',
    );
  }

  // Order by upper bound, catch-all last, regardless of the order the
  // admin sent them in.
  const sorted = [...parsed].sort((a, b) => {
    if (a.maxGrams === null) return 1;
    if (b.maxGrams === null) return -1;
    return a.maxGrams - b.maxGrams;
  });

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].maxGrams;
    const cur = sorted[i].maxGrams;
    if (prev !== null && cur !== null && cur === prev) {
      throw new BadRequestException(
        `Two weight bands both end at ${prev / 1000} kg — each band needs a different "up to" weight.`,
      );
    }
  }

  let nextMin = 0;
  return sorted.map((t, i) => {
    const row = {
      minWeightGrams: nextMin,
      maxWeightGrams: t.maxGrams,
      amount: toMoneyString(t.amount),
      sortOrder: i,
    };
    // Bounds are inclusive and weights are whole grams, so the next band
    // starts one gram above this one's ceiling.
    if (t.maxGrams !== null) nextMin = t.maxGrams + 1;
    return row;
  });
}

/** Parses the optional free-shipping threshold (null clears it). */
export function normalizeFreeShippingThreshold(
  v: number | string | null | undefined,
): string | null {
  if (v === null || v === undefined || v === '') return null;
  const n = toNumber(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new BadRequestException(
      'The free-shipping amount must be more than 0, or left empty to turn it off.',
    );
  }
  return toMoneyString(n);
}

/** Total order weight in whole grams, from per-line kg weights. */
export function totalWeightGrams(
  items: Array<{ weightKg?: unknown; quantity?: unknown }>,
): number {
  return items.reduce<number>((sum, it) => {
    const kg = it.weightKg == null ? 0 : Number(it.weightKg);
    const grams = Number.isFinite(kg) && kg > 0 ? Math.round(kg * 1000) : 0;
    const qty = Number(it.quantity ?? 0);
    return sum + grams * (Number.isFinite(qty) ? qty : 0);
  }, 0);
}

export function findWeightTier(
  tiers: ShippingWeightTierRow[],
  weightGrams: number,
): ShippingWeightTierRow | null {
  const ordered = [...tiers].sort((a, b) => {
    if (a.maxWeightGrams === null) return 1;
    if (b.maxWeightGrams === null) return -1;
    return a.maxWeightGrams - b.maxWeightGrams;
  });
  return (
    ordered.find(
      (t) =>
        weightGrams >= (t.minWeightGrams ?? 0) &&
        (t.maxWeightGrams === null || weightGrams <= t.maxWeightGrams),
    ) ?? null
  );
}

/**
 * Prices one option for one order.
 *
 * @param orderSubtotal the item total after discounts — what the
 *   free-shipping threshold is compared against (tax and shipping
 *   excluded, so the threshold can't be reached by the shipping fee itself
 *   or by tax).
 */
export function resolveShippingOptionPrice(
  option: ShippingOptionPricingFields,
  tiers: ShippingWeightTierRow[],
  ctx: { totalWeightGrams: number; orderSubtotal: number },
): ResolvedShippingPrice {
  let basePrice: number;
  let tierId: string | null = null;

  if (option.pricingMode === 'weight') {
    const tier = findWeightTier(tiers, ctx.totalWeightGrams);
    if (!tier) {
      return { available: false, reason: 'no_matching_weight_tier' };
    }
    basePrice = toNumber(tier.amount);
    tierId = tier.id ?? null;
  } else {
    basePrice = toNumber(option.price);
  }
  if (!Number.isFinite(basePrice) || basePrice < 0) basePrice = 0;

  const threshold = toNumber(option.freeShippingThreshold);
  const freeByThreshold =
    Number.isFinite(threshold) &&
    threshold > 0 &&
    Number.isFinite(ctx.orderSubtotal) &&
    ctx.orderSubtotal >= threshold;

  return {
    available: true,
    price: toMoneyString(freeByThreshold ? 0 : basePrice),
    basePrice: toMoneyString(basePrice),
    freeByThreshold,
    tierId,
  };
}
