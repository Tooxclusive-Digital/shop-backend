/// <reference types="jest" />
import {
  AGENT_REPLY_CREDITS,
  AgentLiveService,
  historyOf,
} from '../services/agent-live.service';
import { verifyConversationContext } from 'src/infrastructure/ai-service/conversation-context';

const KEY = 'shared-key';
const CONV = '01a1b000-0000-7000-8000-000000000009';
const at = (s: number) => new Date(Date.UTC(2026, 10, 17, 12, 0, s));

// A drizzle query: every builder method returns itself; awaiting it gives
// its result.
function query(result: unknown) {
  const q: any = {};
  for (const m of [
    'from',
    'where',
    'limit',
    'innerJoin',
    'leftJoin',
    'values',
    'returning',
  ]) {
    q[m] = jest.fn(() => q);
  }
  q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
  return q;
}

const message = (id: string, author: string, body: string, s: number): any => ({
  id,
  author,
  body,
  direction:
    author === 'customer' ? 'in' : author === 'system' ? 'event' : 'out',
  createdAt: at(s),
});

function setup(
  opts: {
    agent?: object | null;
    conversation?: object;
    recent?: object[];
    balance?: number;
    plan?: { status: string; name: string };
    reply?: object;
    locked?: boolean;
    noKey?: boolean;
  } = {},
) {
  const inserted: any[] = [];
  // loadShop reads the store with its company, then whether it has a product
  // on the website. Twice, for the tests where the agent answers twice.
  const shop = [
    { storeName: 'Ivory Lane', currency: 'NGN', timezone: 'Africa/Lagos' },
  ];
  const selects: unknown[] = [shop, [], shop, []];
  const db = {
    select: jest.fn(() => query(selects.shift() ?? [])),
    insert: jest.fn(() => {
      const q = query([{ id: 'log1' }]);
      q.values = jest.fn((v: unknown) => {
        inserted.push(v);
        return q;
      });
      return q;
    }),
  };
  const agent =
    opts.agent === undefined
      ? {
          name: 'Temi',
          tone: 'warm',
          voice: '',
          greeting: null,
          ownerReference: 'the team',
          knowledge: '',
          channels: ['web'],
          paused: false,
          selling: { checkoutLinks: true },
          dailyCreditLimit: null,
        }
      : opts.agent;
  const settings = { get: jest.fn(async () => agent) };
  const stores = {
    getPrimaryStoreUrl: jest.fn(async () => ({
      url: 'https://ivorylane.example',
    })),
  };
  const post = jest.fn(async () => ({
    reply: 'The Oak bed frame is ₦450,000.',
    toolCalls: [{ name: 'search_products', args: {}, result: {} }],
    handover: null,
    optOut: false,
    answeredBy: 'model',
    model: 'gpt-test',
    ...(opts.reply ?? {}),
  }));
  const config = {
    get: (k: string) => (k === 'AI_SERVICE_KEY' && !opts.noKey ? KEY : ''),
  };
  const conversation = {
    id: CONV,
    companyId: 'c1',
    storeId: 's1',
    channel: 'web',
    status: 'open',
    handledBy: 'agent',
    customerId: null,
    ...(opts.conversation ?? {}),
  };
  const conversations = {
    get: jest.fn(async () => conversation),
    recentMessages: jest.fn(
      async () =>
        opts.recent ?? [
          message('m1', 'customer', 'hi', 1),
          message('m2', 'agent', "Hi! I'm Temi.", 2),
          message('m3', 'customer', 'how much is the oak bed', 3),
          message('m4', 'customer', 'in queen', 4),
        ],
    ),
    addMessage: jest.fn(async () => ({ id: 'out1' })),
    handOver: jest.fn(async () => undefined),
    leaveToTeam: jest.fn(async () => undefined),
    markAnswered: jest.fn(async () => undefined),
  };
  const credits = {
    getBalance: jest.fn(async () => ({ balance: opts.balance ?? 100 })),
    debit: jest.fn(async () => ({})),
  };
  const subscriptions = {
    getWithPlan: jest.fn(async () => ({
      status: opts.plan?.status ?? 'active',
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
      trialEndsAt: null,
      plan: { name: opts.plan?.name ?? 'Pro' },
    })),
  };
  const redis = {
    set: jest.fn(async () => (opts.locked ? null : 'OK')),
    del: jest.fn(async () => 1),
  };
  const queue = { client: Promise.resolve(redis), add: jest.fn() };
  const chatCart = { lines: jest.fn(async () => []) };

  const service = new AgentLiveService(
    db as any,
    settings as any,
    stores as any,
    { post } as any,
    config as any,
    conversations as any,
    credits as any,
    subscriptions as any,
    chatCart as any,
    queue as any,
  );
  return {
    service,
    post,
    inserted,
    conversations,
    credits,
    queue,
    redis,
    chatCart,
  };
}

describe('AgentLiveService', () => {
  it('answers everything since the last reply, in live mode, and charges it', async () => {
    const { service, post, inserted, conversations, credits, redis, chatCart } =
      setup();
    await service.respond(CONV);

    const [path, body] = post.mock.calls[0] as unknown as [string, any];
    expect(path).toBe('/agent/turn');
    // Both unanswered messages, as one turn.
    expect(body.message).toBe('how much is the oak bed\nin queen');
    expect(body.history).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: "Hi! I'm Temi." },
    ]);
    expect(
      verifyConversationContext(body.conversationContext, KEY),
    ).toMatchObject({ mode: 'live', conversationId: CONV, customerId: null });
    // The chat's own cart, live.
    expect(chatCart.lines).toHaveBeenCalledWith({
      companyId: 'c1',
      storeId: 's1',
      conversationId: CONV,
      customerId: null,
      mode: 'live',
    });
    expect(body.cart).toBeNull();

    expect(inserted[0]).toMatchObject({
      channel: 'web',
      conversationId: CONV,
      customerMessage: 'how much is the oak bed\nin queen',
    });
    expect(credits.debit).toHaveBeenCalledWith(
      'c1',
      AGENT_REPLY_CREDITS,
      'ai',
      'agent_reply',
      'log1',
    );
    expect(conversations.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: CONV }),
      {
        author: 'agent',
        body: 'The Oak bed frame is ₦450,000.',
        agentLogId: 'log1',
      },
    );
    // And only those are marked as answered by it.
    expect(conversations.markAnswered).toHaveBeenCalledWith(
      ['m3', 'm4'],
      'log1',
    );
    expect(redis.del).toHaveBeenCalled();
  });

  describe('a message that comes in while it writes a reply', () => {
    // The chat as the database keeps it. `during` arrives while the first
    // reply is being written, so it's saved ahead of that reply.
    function chat(during: any[], opts: Parameters<typeof setup>[0] = {}) {
      const messages = [message('m1', 'customer', 'how much is the bed', 1)];
      const made = setup({ recent: messages, ...opts });
      const { post, conversations, service } = made;
      const answer = post.getMockImplementation()!;
      post.mockImplementationOnce(async () => {
        messages.push(...during);
        return answer();
      });
      let n = 0;
      const turns = ['log1', 'log2'];
      conversations.addMessage.mockImplementation((async (
        _: unknown,
        m: { author: string; body: string; agentLogId?: string },
      ) => {
        const row = message(`r${++n}`, m.author, m.body, 10 * n);
        row.agentLogId = m.agentLogId ? turns[n - 1] : null;
        messages.push(row);
        return row;
      }) as never);
      conversations.markAnswered.mockImplementation((async (ids: string[]) => {
        for (const m of messages) {
          if (ids.includes(m.id)) m.agentLogId = turns[n - 1];
        }
      }) as never);
      const sent = (turn: number) =>
        (post.mock.calls[turn] as unknown as [string, any])[1];
      return { ...made, service, messages, sent };
    }

    it('gets its own answer, once', async () => {
      const { service, post, credits, sent } = chat([
        message('m2', 'customer', 'do you deliver to Ibadan?', 2),
      ]);
      await service.respond(CONV);
      expect(sent(0).message).toBe('how much is the bed');

      // Its own job, which waited for the first reply.
      await service.respond(CONV);
      expect(sent(1).message).toBe('do you deliver to Ibadan?');
      expect(sent(1).history).toEqual([
        { role: 'user', content: 'how much is the bed' },
        { role: 'assistant', content: 'The Oak bed frame is ₦450,000.' },
      ]);

      await service.respond(CONV);
      expect(post).toHaveBeenCalledTimes(2);
      expect(credits.debit).toHaveBeenCalledTimes(2);
    });

    it('is answered together with any others', async () => {
      const { service, post, sent } = chat([
        message('m2', 'customer', 'do you deliver?', 2),
        message('m3', 'customer', 'to Ibadan', 3),
      ]);
      await service.respond(CONV);
      await service.respond(CONV);
      expect(sent(1).message).toBe('do you deliver?\nto Ibadan');
      await service.respond(CONV);
      expect(post).toHaveBeenCalledTimes(2);
    });

    it("isn't answered when the customer took it back", async () => {
      const { service, post } = chat([
        {
          ...message('m2', 'customer', '', 2),
          attachments: [{ kind: 'unsent' }],
        },
      ]);
      await service.respond(CONV);
      await service.respond(CONV);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it("isn't answered when the team replied since", async () => {
      const { service, post, messages } = chat([
        message('m2', 'customer', 'do you deliver?', 2),
      ]);
      await service.respond(CONV);
      messages.push(message('s1', 'staff', 'Yes, everywhere.', 20));
      await service.respond(CONV);
      expect(post).toHaveBeenCalledTimes(1);
    });
  });

  it("doesn't charge a rule's reply", async () => {
    const { service, credits } = setup({
      reply: { answeredBy: 'rule', model: null, toolCalls: [] },
    });
    await service.respond(CONV);
    expect(credits.debit).not.toHaveBeenCalled();
  });

  it('passes a handover to the team, with its kind', async () => {
    const { service, conversations } = setup({
      reply: {
        reply: "I've asked the team.",
        toolCalls: [
          {
            name: 'hand_over',
            args: { reason: 'Wants a refund', kind: 'needs_person' },
            result: {},
          },
        ],
        handover: { reason: 'Wants a refund' },
      },
    });
    await service.respond(CONV);
    expect(conversations.handOver).toHaveBeenCalledWith(
      expect.objectContaining({ id: CONV }),
      'Wants a refund',
      'needs_person',
    );
  });

  it("stays quiet when it isn't the agent's to answer", async () => {
    for (const opts of [
      { agent: { channels: ['web'], paused: true } },
      { agent: { channels: [], paused: false } },
      { conversation: { handledBy: 'team' } },
      { plan: { status: 'active', name: 'Free' } },
      {
        recent: [
          message('m1', 'customer', 'hi', 1),
          message('m2', 'agent', 'Hello!', 2),
        ],
      },
    ]) {
      const { service, post } = setup(opts as any);
      await service.respond(CONV);
      expect(post).not.toHaveBeenCalled();
    }
  });

  it("passes a chat it won't answer to the team, quietly, with why", async () => {
    for (const [opts, reason] of [
      [
        { agent: { name: 'Temi', channels: ['web'], paused: true } },
        'Temi is paused.',
      ],
      [
        { agent: { name: 'Temi', channels: [], paused: false } },
        'Temi is switched off for the website.',
      ],
      [{ plan: { status: 'active', name: 'Free' } }, "Temi isn't on the plan."],
    ] as const) {
      const { service, post, conversations } = setup(opts as any);
      await service.respond(CONV);
      expect(post).not.toHaveBeenCalled();
      expect(conversations.addMessage).not.toHaveBeenCalled();
      expect(conversations.handOver).toHaveBeenCalledWith(
        expect.objectContaining({ id: CONV }),
        reason,
        'needs_person',
      );
    }
  });

  describe('on Instagram', () => {
    const chat = (hoursAgo = 1) => ({
      channel: 'instagram',
      lastInboundAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
    });
    const on = { name: 'Temi', channels: ['instagram'], paused: false };

    it('answers, and tells shop-ai where the customer is', async () => {
      const { service, post, inserted } = setup({
        conversation: chat(),
        agent: { ...on, selling: { checkoutLinks: true } },
        recent: [
          {
            ...message('m1', 'customer', 'how much is this?', 1),
            attachments: [{ kind: 'image' }],
          },
        ],
      });
      await service.respond(CONV);
      const [, body] = post.mock.calls[0] as unknown as [string, any];
      expect(body.channel).toBe('instagram');
      // It can't see a photo, so it's told there was one.
      expect(body.message).toBe('[Photo] how much is this?');
      expect(inserted[0]).toMatchObject({ channel: 'instagram' });
    });

    it('switched off there, leaves the chat to the team and alerts nobody', async () => {
      for (const agent of [
        { ...on, channels: ['web'] },
        { ...on, paused: true },
        null,
      ]) {
        const { service, post, conversations } = setup({
          conversation: chat(),
          agent,
        });
        await service.respond(CONV);
        expect(post).not.toHaveBeenCalled();
        expect(conversations.leaveToTeam).toHaveBeenCalledWith(CONV);
        expect(conversations.handOver).not.toHaveBeenCalled();
      }
    });

    it("doesn't answer a message the customer took back", async () => {
      const gone = {
        ...message('m1', 'customer', '', 1),
        attachments: [{ kind: 'unsent' }],
      };
      const only = setup({ conversation: chat(), agent: on, recent: [gone] });
      await only.service.respond(CONV);
      expect(only.post).not.toHaveBeenCalled();

      const more = setup({
        conversation: chat(),
        agent: { ...on, selling: { checkoutLinks: true } },
        recent: [gone, message('m2', 'customer', 'do you deliver?', 2)],
      });
      await more.service.respond(CONV);
      const [, body] = more.post.mock.calls[0] as unknown as [string, any];
      expect(body.message).toBe('do you deliver?');
    });

    it("doesn't spend credits on a reply Instagram won't take", async () => {
      const { service, post, conversations } = setup({
        conversation: chat(25),
        agent: on,
      });
      await service.respond(CONV);
      expect(post).not.toHaveBeenCalled();
      expect(conversations.addMessage).not.toHaveBeenCalled();
    });
  });

  it("doesn't pass a chat on when it isn't the agent's, or nothing's new", async () => {
    for (const opts of [
      { conversation: { handledBy: 'team' } },
      {
        recent: [
          message('m1', 'customer', 'hi', 1),
          message('m2', 'agent', 'Hello!', 2),
        ],
      },
    ]) {
      const { service, conversations } = setup(opts as any);
      await service.respond(CONV);
      expect(conversations.handOver).not.toHaveBeenCalled();
    }
  });

  it('a trial counts as a paid plan', async () => {
    const { service, post } = setup({
      plan: { status: 'trialing', name: 'Free' },
    });
    await service.respond(CONV);
    expect(post).toHaveBeenCalled();
  });

  it('out of credits, tells the customer the team will reply, and hands over', async () => {
    const { service, post, conversations } = setup({ balance: 1 });
    await service.respond(CONV);
    expect(post).not.toHaveBeenCalled();
    expect(conversations.addMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        author: 'agent',
        body: expect.stringMatching(/passed it to the team/),
      }),
    );
    expect(conversations.handOver).toHaveBeenCalledWith(
      expect.anything(),
      'Out of AI credits.',
      'needs_person',
    );
  });

  it('without AI_SERVICE_KEY, tells the customer the team will reply, and hands over', async () => {
    const { service, post, conversations } = setup({ noKey: true });
    await service.respond(CONV);
    expect(post).not.toHaveBeenCalled();
    expect(conversations.addMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        author: 'agent',
        body: expect.stringMatching(/passed it to the team/),
      }),
    );
    expect(conversations.handOver).toHaveBeenCalledWith(
      expect.anything(),
      'The assistant is not set up on the server.',
      'needs_person',
    );
  });

  it('waits its turn when another reply to the chat is running', async () => {
    const { service, post, queue } = setup({ locked: true });
    await service.respond(CONV);
    expect(post).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      'reply',
      { conversationId: CONV },
      expect.objectContaining({ delay: expect.any(Number) }),
    );
  });
});

describe('AgentLiveService.shownOnWeb', () => {
  it('shows the chat when the agent is live and can pay for a reply', async () => {
    const { service } = setup();
    expect(
      await service.shownOnWeb('c1', 's1', { inChat: false }),
    ).toMatchObject({
      name: 'Temi',
    });
  });

  it("hides it out of credits, so the store's WhatsApp button shows", async () => {
    const { service } = setup({ balance: AGENT_REPLY_CREDITS - 1 });
    expect(await service.shownOnWeb('c1', 's1', { inChat: false })).toBeNull();
  });

  it('keeps it for a visitor already in a chat, out of credits or not', async () => {
    const { service, credits } = setup({ balance: 0 });
    expect(
      await service.shownOnWeb('c1', 's1', { inChat: true }),
    ).toMatchObject({
      name: 'Temi',
    });
    expect(credits.getBalance).not.toHaveBeenCalled();
  });

  it("hides it when the agent isn't live, in a chat or not", async () => {
    const { service } = setup({ agent: null });
    expect(await service.shownOnWeb('c1', 's1', { inChat: true })).toBeNull();
  });
});

describe('historyOf', () => {
  it("is the customer's messages and the shop's replies, the team's marked, without events", () => {
    expect(
      historyOf([
        message('a', 'customer', 'hi', 1),
        message('b', 'system', 'Handed over', 2),
        message('c', 'staff', 'Hello, Ada here.', 3),
        message('d', 'agent', 'The queen is ₦450,000.', 4),
      ]),
    ).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Hello, Ada here.', by: 'team' },
      { role: 'assistant', content: 'The queen is ₦450,000.' },
    ]);
  });
});
