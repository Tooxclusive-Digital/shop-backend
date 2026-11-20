import type { AgentSettings } from './input/agent-settings.type';

/**
 * The sales agent's tools, by name. The tools themselves are shop-ai's:
 * their definitions (src/domains/agent/agent.tools.ts there) and how they
 * run, matching and wording included (src/domains/agent/tools/), on this
 * backend's agent data (AgentDataService). A turn sends only which tools
 * it may use, so changing a tool never needs the backend (Tyler,
 * 2026-11-18). Every one reads only what the shop already shows
 * customers, plus the one customer's own orders; none takes a company,
 * store or customer from the model.
 */
export const AGENT_TOOL_NAMES: readonly string[] = [
  'search_products',
  'browse_collection',
  'get_product',
  'check_availability',
  'get_delivery_options',
  'get_pickup_points',
  'get_store_info',
  'get_my_orders',
  'get_order_status',
  'update_cart',
  'make_checkout_link',
  'find_services',
  'check_service_times',
  'hand_over',
];

/** The tools that put things in a cart: off with checkout links. */
export const CART_TOOLS = new Set(['update_cart', 'make_checkout_link']);

/** The tools about the shop's products: stock, delivery and the cart. */
export const PRODUCT_TOOLS = new Set([
  'search_products',
  'browse_collection',
  'get_product',
  'check_availability',
  'get_delivery_options',
  'get_pickup_points',
  ...CART_TOOLS,
]);

/** The tools about the services a store takes bookings for. */
export const SERVICE_TOOLS = new Set(['find_services', 'check_service_times']);

/**
 * What a store offers customers: products on its website, bookings for
 * its services, or both. A store with neither still gets the product
 * tools, so a new shop's agent says what it can't find rather than
 * nothing.
 */
export type StoreOffer = { products: boolean; services: boolean };

export const PRODUCTS_ONLY: StoreOffer = { products: true, services: false };

/**
 * The tools a turn may use:
 * - the product tools where the store sells products (or offers nothing
 *   yet), without the cart when checkout links are switched off (the
 *   agent sends the product's own link instead);
 * - the service tools where it takes bookings, so a makeup artist's agent
 *   is never offered a cart or a delivery fee.
 * Sent to shop-ai and signed into the turn's context, so a tool call is
 * checked against it too.
 */
export function allowedAgentTools(
  agent: Pick<AgentSettings, 'selling'>,
  offer: StoreOffer = PRODUCTS_ONLY,
): string[] {
  const products = offer.products || !offer.services;
  return AGENT_TOOL_NAMES.filter((name) => {
    if (SERVICE_TOOLS.has(name)) return offer.services;
    if (PRODUCT_TOOLS.has(name) && !products) return false;
    return agent.selling.checkoutLinks || !CART_TOOLS.has(name);
  });
}

/**
 * Why a chat was passed to a person: a gap the merchant can teach on Train
 * (cant_answer), or something only a person at the shop can deal with
 * (needs_person). Anything else counts as needs_person, so a complaint
 * labelled wrongly still reaches someone.
 */
export const AGENT_HANDOVER_KINDS = ['cant_answer', 'needs_person'] as const;
export type AgentHandoverKind = (typeof AGENT_HANDOVER_KINDS)[number];

export function handoverKindOf(value: unknown): AgentHandoverKind {
  return value === 'cant_answer' ? 'cant_answer' : 'needs_person';
}
