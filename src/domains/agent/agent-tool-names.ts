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
  'hand_over',
];

/** The tools that put things in a cart: off with checkout links. */
export const CART_TOOLS = new Set(['update_cart', 'make_checkout_link']);

/**
 * The tools a turn may use. Checkout links switched off: no cart, and the
 * agent sends the product's own link instead. Sent to shop-ai and signed
 * into the turn's context, so a tool call is checked against it too.
 */
export function allowedAgentTools(
  agent: Pick<AgentSettings, 'selling'>,
): string[] {
  return AGENT_TOOL_NAMES.filter(
    (name) => agent.selling.checkoutLinks || !CART_TOOLS.has(name),
  );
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
