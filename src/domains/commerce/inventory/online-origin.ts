import { regionKey } from 'src/domains/fulfillment/shipping/coverage/region-match';

/** A location an online order could ship from (see rankOnlineOrigins). */
export type OnlineOriginCandidate = {
  id: string;
  type: string;
  region: string | null;
};

export type OnlineOriginChoice = { locationId: string; fillsAll: boolean };

/**
 * Orders the locations an online order could ship from, best first, the
 * way Shopify's order routing does, with "closest" taken as the same
 * state: our addresses are too loose to measure distance on.
 *
 * 1. One that can send the whole order. We don't split an order across
 *    locations, so a location missing a line can't take it.
 * 2. One in the customer's state, going by the state on the location's
 *    own address.
 * 3. A warehouse before a shop.
 * 4. The most stock left over once the order is taken.
 *
 * Ties keep the order the candidates came in. `sellable` is per location,
 * per variant; `required` is per variant, bundles already expanded.
 */
export function rankOnlineOrigins(
  candidates: OnlineOriginCandidate[],
  sellable: Map<string, Map<string, number>>,
  required: Map<string, number>,
  destinationState?: string | null,
): OnlineOriginChoice[] {
  const destination = destinationState?.trim()
    ? regionKey(destinationState)
    : null;

  const scored = candidates.map((c, index) => {
    const stock = sellable.get(c.id);
    let fillsAll = true;
    let leftover = 0;
    for (const [variantId, quantity] of required) {
      const have = stock?.get(variantId) ?? 0;
      if (have < quantity) fillsAll = false;
      leftover += have - quantity;
    }
    return {
      locationId: c.id,
      fillsAll,
      sameState:
        !!destination && !!c.region && regionKey(c.region) === destination,
      warehouse: c.type === 'warehouse',
      leftover,
      index,
    };
  });

  scored.sort(
    (a, b) =>
      Number(b.fillsAll) - Number(a.fillsAll) ||
      Number(b.sameState) - Number(a.sameState) ||
      Number(b.warehouse) - Number(a.warehouse) ||
      b.leftover - a.leftover ||
      a.index - b.index,
  );

  return scored.map(({ locationId, fillsAll }) => ({ locationId, fillsAll }));
}

/** Stock held for an order at one location. */
export type StockHold = {
  locationId: string;
  variantId: string;
  quantity: number;
};

/**
 * Where an order's stock is held once it's known where it ships from
 * (`origin`): the shipping location holds as much as it has of each
 * line, and the rest is held at the other candidates for the merchant to
 * bring there. Those in the shipping location's state go first (the
 * cheapest move), then the ones with the most of it. `short` is what none
 * of them has. `sellable` and `required` are as for rankOnlineOrigins.
 */
export function planHolds(
  origin: string,
  candidates: OnlineOriginCandidate[],
  sellable: Map<string, Map<string, number>>,
  required: Map<string, number>,
): {
  holds: StockHold[];
  short: { variantId: string; quantity: number }[];
} {
  const originRegion = candidates.find((c) => c.id === origin)?.region;
  const home = originRegion?.trim() ? regionKey(originRegion) : null;
  const near = (c: OnlineOriginCandidate) =>
    !!home && !!c.region && regionKey(c.region) === home;
  const have = (locationId: string, variantId: string) =>
    Math.max(0, sellable.get(locationId)?.get(variantId) ?? 0);

  const holds: StockHold[] = [];
  const short: { variantId: string; quantity: number }[] = [];
  for (const [variantId, need] of required) {
    let left = need;
    const take = (locationId: string) => {
      const quantity = Math.min(have(locationId, variantId), left);
      if (quantity > 0) {
        holds.push({ locationId, variantId, quantity });
        left -= quantity;
      }
    };
    take(origin);
    const others = candidates
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => c.id !== origin)
      .sort(
        (a, b) =>
          Number(near(b.c)) - Number(near(a.c)) ||
          have(b.c.id, variantId) - have(a.c.id, variantId) ||
          a.index - b.index,
      );
    for (const { c } of others) {
      if (left <= 0) break;
      take(c.id);
    }
    if (left > 0) short.push({ variantId, quantity: left });
  }
  return { holds, short };
}
