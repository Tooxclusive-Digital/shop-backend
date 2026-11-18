import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companies, stores } from 'src/infrastructure/drizzle/schema';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { todayIn } from 'src/domains/assistant/services/assistant-context.service';
import { AGENT_TOOL_SCHEMAS, CART_TOOLS } from '../agent-tool-schemas';
import type { AgentSettings } from '../input/agent-settings.type';
import { cartSummary, type ChatCartLine } from './agent-cart.service';

/** What shop-ai sends back for one turn. */
export type AgentTurnResult = {
  reply: string;
  toolCalls: Array<{
    name: string;
    args: Record<string, unknown>;
    result: unknown;
  }>;
  handover: { reason: string } | null;
  optOut: boolean;
  answeredBy: 'rule' | 'model';
  model: string | null;
};

export type AgentShop = {
  storeName: string;
  currency: string;
  website: string | null;
  today: string;
};

/** The shop as the agent knows it: name, currency, website and today. */
export async function loadShop(
  conn: db,
  storesService: StoresService,
  companyId: string,
  storeId: string,
): Promise<AgentShop> {
  const [[row], { url }] = await Promise.all([
    conn
      .select({
        storeName: stores.name,
        currency: stores.defaultCurrency,
        timezone: companies.timezone,
      })
      .from(stores)
      .innerJoin(companies, eq(companies.id, stores.companyId))
      .where(and(eq(stores.id, storeId), eq(stores.companyId, companyId)))
      .limit(1),
    storesService.getPrimaryStoreUrl(companyId, storeId),
  ]);
  if (!row) throw new NotFoundException('Store not found');
  return {
    storeName: row.storeName,
    currency: row.currency || 'NGN',
    website: url ? url.replace(/\/+$/, '') : null,
    today: todayIn(row.timezone || 'UTC'),
  };
}

/**
 * The body of one turn for shop-ai's /agent/turn: the agent's own
 * settings, its tools (without checkout links when the merchant switched
 * them off), the shop, the customer, and the signed context its tools run
 * with.
 */
export function turnBody(input: {
  agent: AgentSettings;
  shop: AgentShop;
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  customer: { signedIn: boolean; firstName: string | null };
  /** What's in the chat's cart; empty before anything is chosen. */
  cart: ChatCartLine[];
  conversationContext: string;
}) {
  const { agent } = input;
  return {
    message: input.message,
    history: input.history,
    // Checkout links switched off: no cart, and the agent sends the
    // product's own link instead.
    tools: AGENT_TOOL_SCHEMAS.filter(
      (t) =>
        agent.selling.checkoutLinks ||
        t.type !== 'function' ||
        !CART_TOOLS.has(t.function.name),
    ),
    agent: {
      name: agent.name,
      tone: agent.tone,
      voice: agent.voice,
      greeting: agent.greeting,
      ownerReference: agent.ownerReference,
      knowledge: agent.knowledge,
    },
    shop: input.shop,
    customer: input.customer,
    // The cart is kept per chat, so what was chosen is never lost to a
    // long chat: the model sees it every turn.
    cart: input.cart.length
      ? cartSummary(input.cart, input.shop.currency)
      : null,
    // The shop and customer always come from here, never from the model:
    // tools run with exactly these.
    conversationContext: input.conversationContext,
  };
}
