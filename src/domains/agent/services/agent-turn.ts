import { NotFoundException } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  productChannels,
  products,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { todayIn } from 'src/domains/assistant/services/assistant-context.service';
import { allowedAgentTools, type StoreOffer } from '../agent-tool-names';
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
  /** What it offers, for the tools the agent gets. Not sent to shop-ai. */
  offer: StoreOffer;
};

/**
 * The shop as the agent knows it: name, currency, website and today, and
 * what it offers: products on its website, bookings, or both.
 */
export async function loadShop(
  conn: db,
  storesService: StoresService,
  companyId: string,
  storeId: string,
): Promise<AgentShop> {
  const [[row], { url }, [product]] = await Promise.all([
    conn
      .select({
        storeName: stores.name,
        currency: stores.defaultCurrency,
        timezone: companies.timezone,
        bookingsEnabled: stores.bookingsEnabled,
      })
      .from(stores)
      .innerJoin(companies, eq(companies.id, stores.companyId))
      .where(and(eq(stores.id, storeId), eq(stores.companyId, companyId)))
      .limit(1),
    storesService.getPrimaryStoreUrl(companyId, storeId),
    // One product on the website is enough to sell products.
    conn
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          eq(products.status, 'active'),
          isNull(products.deletedAt),
          sql`exists (select 1 from ${productChannels} pc where pc.product_id = ${products.id} and pc.channel = 'storefront')`,
        ),
      )
      .limit(1),
  ]);
  if (!row) throw new NotFoundException('Store not found');
  return {
    storeName: row.storeName,
    currency: row.currency || 'NGN',
    website: url ? url.replace(/\/+$/, '') : null,
    today: todayIn(row.timezone || 'UTC'),
    offer: { products: !!product, services: row.bookingsEnabled === true },
  };
}

/**
 * The body of one turn for shop-ai's /agent/turn: the agent's own
 * settings, which tools it may use (without the cart tools when the
 * merchant switched checkout links off; shop-ai has their definitions),
 * the shop, the customer, and the signed context its tools run with.
 */
export function turnBody(input: {
  agent: AgentSettings;
  shop: AgentShop;
  message: string;
  /** `by` marks a reply someone on the team wrote, not the agent. */
  history: Array<{
    role: 'user' | 'assistant';
    content: string;
    by?: 'team';
  }>;
  customer: { signedIn: boolean; firstName: string | null };
  /** What's in the chat's cart; empty before anything is chosen. */
  cart: ChatCartLine[];
  /** Where the customer is: what a reply may look like differs. */
  channel?: 'web' | 'instagram';
  conversationContext: string;
}) {
  const { agent } = input;
  const { offer, ...shop } = input.shop;
  return {
    message: input.message,
    history: input.history,
    allowedTools: allowedAgentTools(agent, offer),
    agent: {
      name: agent.name,
      tone: agent.tone,
      voice: agent.voice,
      greeting: agent.greeting,
      ownerReference: agent.ownerReference,
      knowledge: agent.knowledge,
    },
    shop,
    customer: input.customer,
    channel: input.channel ?? 'web',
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
