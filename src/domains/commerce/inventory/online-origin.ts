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
