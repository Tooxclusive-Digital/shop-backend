/// <reference types="jest" />
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  AgentTryService,
  handoverKindFor,
} from '../services/agent-try.service';
import { AGENT_TOOL_NAMES, SERVICE_TOOLS } from '../agent-tool-names';

// A store selling products, without bookings: every tool but the services.
const PRODUCT_STORE_TOOLS = AGENT_TOOL_NAMES.filter(
  (n) => !SERVICE_TOOLS.has(n),
);
import { verifyConversationContext } from 'src/infrastructure/ai-service/conversation-context';

const KEY = 'shared-key';
const CONV = '01a1b000-0000-7000-8000-000000000001';

// A drizzle query: every builder method returns itself; awaiting it gives
// the next queued result.
function query(result: unknown) {
  const q: any = {};
  for (const m of [
    'from',
    'where',
    'limit',
    'orderBy',
    'innerJoin',
    'values',
    'set',
    'returning',
  ]) {
    q[m] = jest.fn(() => q);
  }
  q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
  return q;
}

function setup(
  opts: {
    agent?: object | null;
    customer?: object | null;
    history?: object[];
    updated?: object[];
    /** What's in the chat's cart. */
    cart?: object[];
  } = {},
) {
  const selects: unknown[] = [];
  const inserted: any[] = [];
  const db = {
    select: jest.fn(() => query(selects.shift())),
    insert: jest.fn(() => {
      const q = query([{ id: 'log1' }]);
      q.values = jest.fn((v: unknown) => {
        inserted.push(v);
        return q;
      });
      return q;
    }),
    update: jest.fn(() => query(opts.updated ?? [{ id: 'log1' }])),
  };
  const settings = {
    get: jest.fn(async () =>
      opts.agent === undefined
        ? {
            name: 'Ejiro',
            tone: 'warm',
            voice: 'Short and cheerful.',
            greeting: null,
            ownerReference: 'my boss',
            selling: { checkoutLinks: true },
            knowledge: 'Returns in 7 days.',
          }
        : opts.agent,
    ),
  };
  const stores = {
    getPrimaryStoreUrl: jest.fn(async () => ({
      url: 'https://ivorylane.example/',
    })),
  };
  const post = jest.fn(async () => ({
    reply: 'The Oak king bed is ₦450,000.',
    toolCalls: [{ name: 'search_products', args: {}, result: {} }],
    handover: null,
    optOut: false,
    answeredBy: 'model',
    model: 'gpt-test',
  }));
  const config = { get: (k: string) => (k === 'AI_SERVICE_KEY' ? KEY : '') };

  const queue = (customerId: string | null) => {
    if (customerId) {
      selects.push(
        opts.customer === undefined
          ? [{ id: customerId, firstName: 'Amaka' }]
          : opts.customer
            ? [opts.customer]
            : [],
      );
    }
    selects.push(opts.history ?? []);
    selects.push([
      { storeName: 'Ivory Lane', currency: 'NGN', timezone: 'Africa/Lagos' },
    ]);
    // loadShop: one product on the website.
    selects.push([{ id: 'p1' }]);
  };

  const chatCart = { lines: jest.fn(async () => opts.cart ?? []) };

  const service = new AgentTryService(
    db as any,
    settings as any,
    stores as any,
    { post } as any,
    config as any,
    chatCart as any,
  );
  return { service, post, inserted, queue, db, chatCart };
}

describe('AgentTryService', () => {
  it('asks for setup before the first try', async () => {
    const { service, queue } = setup({ agent: null });
    queue(null);
    await expect(
      service.turn('c1', 's1', 'u1', { conversationId: CONV, message: 'hi' }),
    ).rejects.toThrow(BadRequestException);
  });

  it("plays a guest: Temi's tools, a signed try context, and a log", async () => {
    const { service, post, inserted, queue } = setup({
      history: [
        {
          customerMessage: 'hello',
          agentReply: "Hi! I'm Ejiro.",
          customerId: null,
        },
      ],
    });
    queue(null);

    const result = await service.turn('c1', 's1', 'u1', {
      conversationId: CONV,
      message: 'How much is the oak bed?',
    });

    const [path, body] = post.mock.calls[0] as unknown as [string, any];
    expect(path).toBe('/agent/turn');
    expect(body).toMatchObject({
      message: 'How much is the oak bed?',
      history: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: "Hi! I'm Ejiro." },
      ],
      agent: {
        name: 'Ejiro',
        tone: 'warm',
        voice: 'Short and cheerful.',
        greeting: null,
        ownerReference: 'my boss',
        knowledge: 'Returns in 7 days.',
      },
      shop: {
        storeName: 'Ivory Lane',
        currency: 'NGN',
        website: 'https://ivorylane.example',
      },
      customer: { signedIn: false, firstName: null },
      // Nothing chosen yet.
      cart: null,
    });
    // Which tools it may use; shop-ai has their definitions.
    expect(body.allowedTools).toEqual(PRODUCT_STORE_TOOLS);
    expect(body).not.toHaveProperty('tools');
    expect(
      verifyConversationContext(body.conversationContext, KEY),
    ).toMatchObject({
      companyId: 'c1',
      storeId: 's1',
      conversationId: CONV,
      customerId: null,
      mode: 'try',
      tools: PRODUCT_STORE_TOOLS,
    });

    expect(inserted[0]).toMatchObject({
      companyId: 'c1',
      storeId: 's1',
      conversationId: CONV,
      channel: 'try',
      userId: 'u1',
      customerId: null,
      customerMessage: 'How much is the oak bed?',
      agentReply: 'The Oak king bed is ₦450,000.',
      model: 'gpt-test',
    });
    expect(result).toMatchObject({
      logId: 'log1',
      reply: 'The Oak king bed is ₦450,000.',
      answeredBy: 'model',
    });
  });

  it("plays one of the company's customers, signed in by first name", async () => {
    const { service, post, queue } = setup();
    queue('cust1');
    await service.turn('c1', 's1', 'u1', {
      conversationId: CONV,
      message: 'Where is my order?',
      customerId: 'cust1',
    });
    const body = (post.mock.calls[0] as unknown as [string, any])[1];
    expect(body.customer).toEqual({ signedIn: true, firstName: 'Amaka' });
    expect(
      verifyConversationContext(body.conversationContext, KEY)?.customerId,
    ).toBe('cust1');
  });

  it('leaves checkout links out when the merchant switched them off', async () => {
    const { service, post, queue } = setup({
      agent: {
        name: 'Ejiro',
        tone: 'warm',
        voice: '',
        greeting: null,
        ownerReference: 'the team',
        selling: { checkoutLinks: false },
        knowledge: '',
      },
    });
    queue(null);
    await service.turn('c1', 's1', 'u1', {
      conversationId: CONV,
      message: 'hi',
    });
    const body = (post.mock.calls[0] as unknown as [string, any])[1];
    const signed = verifyConversationContext(body.conversationContext, KEY);
    // Neither offered nor runnable: the context's tools are checked on
    // every tool call.
    for (const names of [body.allowedTools, signed?.tools]) {
      expect(names).not.toContain('make_checkout_link');
      expect(names).not.toContain('update_cart');
      expect(names).toContain('search_products');
    }
  });

  it("shows the model the chat's cart, kept in try mode", async () => {
    const { service, post, queue, chatCart } = setup({
      cart: [
        {
          productId: 'p1',
          variantId: 'v1',
          name: 'Oak bed frame (Size: Queen)',
          quantity: 2,
          unitPrice: 450000,
        },
      ],
    });
    queue(null);
    await service.turn('c1', 's1', 'u1', {
      conversationId: CONV,
      message: "what's in my cart?",
    });
    expect(chatCart.lines).toHaveBeenCalledWith({
      companyId: 'c1',
      storeId: 's1',
      conversationId: CONV,
      customerId: null,
      mode: 'try',
    });
    const body = (post.mock.calls[0] as unknown as [string, any])[1];
    expect(body.cart).toEqual({
      items: [
        {
          name: 'Oak bed frame (Size: Queen)',
          quantity: 2,
          price: '₦450,000',
        },
      ],
      subtotal: '₦900,000',
    });
  });

  it("won't play another company's customer", async () => {
    const { service, post, queue } = setup({ customer: null });
    queue('cust-elsewhere');
    await expect(
      service.turn('c1', 's1', 'u1', {
        conversationId: CONV,
        message: 'Where is my order?',
        customerId: 'cust-elsewhere',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps one customer per chat', async () => {
    const { service, post, queue } = setup({
      history: [{ customerMessage: 'hi', agentReply: 'Hi!', customerId: null }],
    });
    queue('cust1');
    await expect(
      service.turn('c1', 's1', 'u1', {
        conversationId: CONV,
        message: 'Where is my order?',
        customerId: 'cust1',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(post).not.toHaveBeenCalled();
  });

  it("logs a rule's answer with no model", async () => {
    const { service, post, inserted, queue } = setup();
    post.mockResolvedValueOnce({
      reply: 'Hi!',
      toolCalls: [],
      handover: null,
      optOut: false,
      answeredBy: 'rule',
      model: null,
    } as any);
    queue(null);
    await service.turn('c1', 's1', 'u1', {
      conversationId: CONV,
      message: 'hi',
    });
    expect(inserted[0]).toMatchObject({ model: 'rule', toolCalls: null });
  });

  it("rates only this store's replies", async () => {
    const { service } = setup({ updated: [] });
    await expect(
      service.rate('c1', 's1', 'u1', 'log-elsewhere', 'good'),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('handoverKindFor', () => {
  const call = (kind?: string) => ({
    name: 'hand_over',
    args: kind ? { kind } : {},
    result: {},
  });

  it('takes the kind the model gave hand_over', () => {
    expect(
      handoverKindFor({
        handover: { reason: 'Asks about assembly' },
        toolCalls: [call('cant_answer')],
        answeredBy: 'model',
      }),
    ).toBe('cant_answer');
  });

  it('treats a missing or unknown kind as needing a person', () => {
    expect(
      handoverKindFor({
        handover: { reason: 'Wants a refund' },
        toolCalls: [call()],
        answeredBy: 'model',
      }),
    ).toBe('needs_person');
  });

  it('a rule hands over to a person; a reply that never came had no answer', () => {
    expect(
      handoverKindFor({
        handover: { reason: 'The customer asked for a person.' },
        toolCalls: [],
        answeredBy: 'rule',
      }),
    ).toBe('needs_person');
    expect(
      handoverKindFor({
        handover: { reason: 'The assistant had no answer.' },
        toolCalls: [],
        answeredBy: 'model',
      }),
    ).toBe('cant_answer');
  });

  it('is null without a handover', () => {
    expect(
      handoverKindFor({ handover: null, toolCalls: [], answeredBy: 'model' }),
    ).toBeNull();
  });
});
