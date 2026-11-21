// The records tools reach payment links, which use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AssistantChatService } from '../services/assistant-chat.service';
import {
  ASSISTANT_TOOL_NAMES,
  allowedToolsFor,
} from '../services/assistant-tool-access';
import { titleFrom } from '../services/assistant-session.service';
import { verifyTurnContext } from 'src/infrastructure/ai-service/turn-context';

const KEY = 'shared-key';
const COMPANY = 'c0000000-0000-4000-8000-000000000001';
const STORE = 's0000000-0000-4000-8000-000000000002';
const USER = 'u0000000-0000-4000-8000-000000000003';
const CHAT = {
  id: 'chat-1',
  title: 'Earlier',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const STORE_CONTEXT = {
  companyName: 'LSA Home',
  storeName: 'LSA Home',
  currency: 'NGN',
  timezone: 'Africa/Lagos',
  today: 'Monday 17 November 2026',
  locations: [
    {
      name: 'Lekki',
      type: 'shop',
      isDefault: true,
      shipsOnline: true,
      city: 'Lagos',
    },
  ],
  currentLocation: 'Lekki',
  person: { firstName: 'Tyler', role: 'owner' },
};

async function* events(...list: Record<string, unknown>[]) {
  for (const e of list) yield e;
}

function setup(
  stream: Record<string, unknown>[] = [],
  {
    latest = CHAT as typeof CHAT | null,
    found = CHAT as typeof CHAT | null,
    takesBookings = true,
  } = {},
) {
  const ai = {
    stream: jest.fn((_path: string, _body: unknown) => events(...stream)),
  };
  const sessions = {
    latest: jest.fn(async () => latest),
    find: jest.fn(async () => found),
    create: jest.fn(async (_c: string, _s: string, _u: string, q: string) => ({
      ...CHAT,
      id: 'chat-new',
      title: titleFrom(q),
    })),
    touch: jest.fn(async () => undefined),
    turns: jest.fn(async () => [{ role: 'user', content: 'earlier' }]),
    list: jest.fn(async () => [CHAT]),
  };
  const log = {
    log: jest.fn(async () => 'log-1'),
    getGoodExamples: jest.fn(async () => [
      { userMessage: 'q', assistantReply: 'a' },
    ]),
    rate: jest.fn(async () => true),
  };
  const config = {
    get: (k: string) => (k === 'AI_SERVICE_KEY' ? KEY : undefined),
  };
  const context = {
    forTurn: jest.fn(async () => STORE_CONTEXT),
  };
  const bookings = { takesBookings: jest.fn(async () => takesBookings) };
  const actions = {
    attachToLog: jest.fn(
      async (_t: string, _c: string, _u: string, _l: string | null) =>
        [] as unknown[],
    ),
    cardsForLogs: jest.fn(
      async (_ids: string[]) => new Map<string, unknown[]>(),
    ),
  };
  const service = new AssistantChatService(
    config as any,
    ai as any,
    sessions as any,
    log as any,
    context as any,
    bookings as any,
    actions as any,
  );
  return { service, ai, sessions, log, context, bookings, actions };
}

const done = (reply: string, toolCalls: unknown[] = []) => ({
  done: { reply, toolCalls, model: 'gpt-4o-mini' },
});

async function collect<T>(gen: AsyncGenerator<T>) {
  const out: T[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe('AssistantChatService (backend side)', () => {
  it("sends shop-ai only the tools this person's role allows, and says when that's limited", async () => {
    const { service, ai } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, [], 'Hi');
    const body = ai.stream.mock.calls[0][1] as any;
    // Names only: shop-ai has the definitions.
    expect(body.allowedTools).toEqual(allowedToolsFor([]));
    expect(body).not.toHaveProperty('tools');
    // Someone with no permissions never gets every tool.
    expect(allowedToolsFor([]).length).toBeLessThan(
      ASSISTANT_TOOL_NAMES.length,
    );
    expect(body.limited).toBe(true);
    // The guides are shop-ai's; no reports without a report permission.
    expect(body).not.toHaveProperty('guides');
    expect(body.reports).toEqual([]);
    // Web unless the app said otherwise: how-to guides differ.
    expect(body.channel).toBe('web');
  });

  it('passes the rows ticked on the page to shop-ai with the page', async () => {
    const { service, ai } = setup([done('ok')]);
    const selection = {
      kind: 'orders' as const,
      items: [
        { id: '0190f3c2-0000-7000-8000-000000000001', label: 'ORD-001058' },
      ],
    };
    await service.chat(
      COMPANY,
      STORE,
      USER,
      ['orders.read'],
      'Chase these',
      'web',
      {
        page: 'orders_list',
        selection,
      },
    );
    const body = ai.stream.mock.calls[0][1] as any;
    expect(body.pageContext).toEqual({ page: 'orders_list', selection });
  });

  it("leaves the Bookings tools out where the store doesn't take bookings", async () => {
    const all = [
      'bookings.appointments.read',
      'bookings.services.read',
      'bookings.resources.read',
    ];
    const { service, ai } = setup([done('ok')], { takesBookings: false });
    await service.chat(COMPANY, STORE, USER, all, 'Hi');
    const body = ai.stream.mock.calls[0][1] as any;
    for (const tool of [
      'get_appointments',
      'get_booking_summary',
      'get_services',
      'get_booking_team',
    ]) {
      expect(body.allowedTools).not.toContain(tool);
    }

    const booking = setup([done('ok')]);
    await booking.service.chat(COMPANY, STORE, USER, all, 'Hi');
    const offered = (booking.ai.stream.mock.calls[0][1] as any).allowedTools;
    expect(offered).toEqual(
      expect.arrayContaining([
        'get_booking_summary',
        'get_services',
        'get_booking_team',
      ]),
    );
  });

  it('sends the reports a role may run, as run_report lists them', async () => {
    const { service, ai } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, ['reports.read'], 'Profit?');
    const body = ai.stream.mock.calls[0][1] as any;
    expect(body.allowedTools).toContain('run_report');
    expect(body.reports.map((r: any) => r.key)).toContain('profit_and_loss');
    for (const report of body.reports) {
      expect(Object.keys(report).sort()).toEqual([
        'description',
        'key',
        'kind',
        'title',
      ]);
    }
  });

  it('gives a limited role no good examples (they hold real figures)', async () => {
    const { service, ai, log } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, [], 'Hi');
    const body = ai.stream.mock.calls[0][1] as any;
    expect(body.goodExamples).toEqual([]);
    expect(log.getGoodExamples).not.toHaveBeenCalled();
  });

  it("sends the chat's earlier turns and signs a turn context from the authenticated request", async () => {
    const { service, ai, sessions } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, ['orders.read'], 'Hi', 'mobile', {
      page: 'orders_list',
    });
    const [path, body] = ai.stream.mock.calls[0] as any;
    expect(path).toBe('/assistant/chat');
    // No chat chosen: the latest from the last 24 hours carries on.
    expect(sessions.latest).toHaveBeenCalledWith(COMPANY, STORE, USER, 24);
    expect(sessions.turns).toHaveBeenCalledWith('chat-1', 20);
    expect(body.history).toEqual([{ role: 'user', content: 'earlier' }]);
    expect(body.pageContext).toEqual({ page: 'orders_list' });
    expect(body.stream).toBe(false);
    const ctx = verifyTurnContext(body.turnContext, KEY);
    expect(ctx).toMatchObject({
      companyId: COMPANY,
      storeId: STORE,
      userId: USER,
      channel: 'mobile',
      permissions: ['orders.read'],
    });
  });

  it('chat() carries on the chat: returns the reply, logs the turn to it and moves it to the top', async () => {
    const toolCalls = [{ name: 'get_recent_orders', args: {}, result: [] }];
    const { service, log, sessions } = setup([
      done('Two orders today.', toolCalls),
    ]);
    const out = await service.chat(
      COMPANY,
      STORE,
      USER,
      [],
      'How many orders?',
      'web',
      undefined,
      { sessionId: 'chat-1' },
    );
    expect(out).toEqual({
      message: 'Two orders today.',
      logId: 'log-1',
      sessionId: 'chat-1',
      actions: [],
    });
    expect(sessions.find).toHaveBeenCalledWith(COMPANY, STORE, USER, 'chat-1');
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'chat-1',
        assistantReply: 'Two orders today.',
        toolCalls,
        model: 'gpt-4o-mini',
        userMessage: 'How many orders?',
      }),
    );
    expect(sessions.touch).toHaveBeenCalledWith('chat-1');
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('a new chat starts with no history and is only saved once the answer is in, titled by the question', async () => {
    const { service, ai, sessions, log } = setup([done('Hello!')]);
    const out = await service.chat(
      COMPANY,
      STORE,
      USER,
      [],
      'What  sold\nbest this week?',
      'web',
      undefined,
      { newSession: true },
    );
    expect(sessions.latest).not.toHaveBeenCalled();
    expect((ai.stream.mock.calls[0][1] as any).history).toEqual([]);
    expect(sessions.create).toHaveBeenCalledWith(
      COMPANY,
      STORE,
      USER,
      'What  sold\nbest this week?',
    );
    expect(out.sessionId).toBe('chat-new');
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'chat-new' }),
    );
    expect(sessions.touch).not.toHaveBeenCalled();
  });

  it("refuses a chat that isn't theirs or has expired, before asking anything", async () => {
    const { service, ai } = setup([done('ok')], { found: null });
    await expect(
      service.chat(COMPANY, STORE, USER, [], 'Hi', 'web', undefined, {
        sessionId: 'someone-elses',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ai.stream).not.toHaveBeenCalled();
  });

  it('chatStream() relays tokens and the correction, then gives the logId and chat last', async () => {
    const { service, ai, log } = setup([
      { token: 'Latest is ' },
      { token: 'ORD-1' },
      { correctedMessage: 'Latest is [ORD-1](/sales/orders/o1)' },
      done('Latest is [ORD-1](/sales/orders/o1)'),
    ]);
    const out = await collect(
      service.chatStream(COMPANY, STORE, USER, [], 'Latest?'),
    );
    expect(out).toEqual([
      { token: 'Latest is ' },
      { token: 'ORD-1' },
      { correctedMessage: 'Latest is [ORD-1](/sales/orders/o1)' },
      { logId: 'log-1', sessionId: 'chat-1', actions: [] },
    ]);
    expect((ai.stream.mock.calls[0][1] as any).stream).toBe(true);
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({
        assistantReply: 'Latest is [ORD-1](/sales/orders/o1)',
        toolCalls: null,
      }),
    );
  });

  it('is a 503 when shop-ai reports an error or ends without an answer, and saves nothing', async () => {
    const failing = setup([{ error: 'model down' }], { latest: null });
    await expect(
      failing.service.chat(COMPANY, STORE, USER, [], 'Hi'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const empty = setup([]);
    await expect(
      collect(empty.service.chatStream(COMPANY, STORE, USER, [], 'Hi')),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(failing.log.log).not.toHaveBeenCalled();
    expect(failing.sessions.create).not.toHaveBeenCalled();
  });

  it("still answers when the chat can't be saved", async () => {
    const { service, sessions, log } = setup([done('ok')], { latest: null });
    sessions.create.mockRejectedValueOnce(new Error('db down'));
    const out = await service.chat(COMPANY, STORE, USER, [], 'Hi');
    expect(out).toEqual({
      message: 'ok',
      logId: 'log-1',
      sessionId: null,
      actions: [],
    });
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: null }),
    );
  });

  it("getHistory() (clients that don't know chats) is the latest chat from the last 24 hours, or nothing", async () => {
    const withChat = setup();
    expect(await withChat.service.getHistory(COMPANY, STORE, USER)).toEqual([
      { role: 'user', content: 'earlier' },
    ]);
    const none = setup([], { latest: null });
    expect(await none.service.getHistory(COMPANY, STORE, USER)).toEqual([]);
  });

  it("getChat() is a 404 for a chat that isn't theirs", async () => {
    const { service } = setup([], { found: null });
    await expect(
      service.getChat(COMPANY, STORE, USER, 'nope'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sends shop-ai the business, store, locations and person for the turn', async () => {
    const { service, ai, context } = setup([done('ok')]);
    await service.chat(
      COMPANY,
      STORE,
      USER,
      [],
      'Which company is this?',
      'web',
      undefined,
      {
        person: { firstName: 'Tyler', role: 'owner' },
        locationId: 'loc-1',
      },
    );
    expect(context.forTurn).toHaveBeenCalledWith(
      COMPANY,
      STORE,
      { firstName: 'Tyler', role: 'owner' },
      'loc-1',
    );
    expect((ai.stream.mock.calls[0][1] as any).storeContext).toEqual(
      STORE_CONTEXT,
    );
  });

  it("still answers when the store context can't be built, just without it", async () => {
    const { service, ai, context } = setup([done('ok')]);
    context.forTurn.mockRejectedValueOnce(new Error('db blip'));
    const out = await service.chat(
      COMPANY,
      STORE,
      USER,
      [],
      'Hi',
      'web',
      undefined,
      {
        person: { firstName: 'Tyler', role: 'owner' },
      },
    );
    expect(out.message).toBe('ok');
    expect((ai.stream.mock.calls[0][1] as any).storeContext).toBeUndefined();
  });

  it('files the changes a turn proposed under its log and returns them as cards', async () => {
    const card = {
      id: 'a1',
      kind: 'price_change',
      title: 'Raise prices by 10%',
      status: 'pending',
    };
    const { service, ai, actions } = setup([done('Check the card.')]);
    actions.attachToLog.mockResolvedValueOnce([card]);
    const out = await service.chat(
      COMPANY,
      STORE,
      USER,
      ['products.update'],
      'Put these up 10%',
    );
    const ctx = verifyTurnContext(
      (ai.stream.mock.calls[0][1] as any).turnContext,
      KEY,
    );
    // The tools file what they propose under the turn the backend signed.
    expect(ctx?.turnId).toEqual(expect.any(String));
    expect(actions.attachToLog).toHaveBeenCalledWith(
      ctx!.turnId,
      COMPANY,
      USER,
      'log-1',
    );
    expect(out.actions).toEqual([card]);
  });

  it('offers the change tools on the web only: the app has no cards', async () => {
    const { service, ai } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, ['products.update'], 'Hi', 'web');
    expect((ai.stream.mock.calls[0][1] as any).allowedTools).toContain(
      'propose_price_change',
    );

    const app = setup([done('ok')]);
    await app.service.chat(
      COMPANY,
      STORE,
      USER,
      ['products.update'],
      'Hi',
      'mobile',
    );
    expect((app.ai.stream.mock.calls[0][1] as any).allowedTools).not.toContain(
      'propose_price_change',
    );
  });

  it('tells the model what became of the cards it proposed earlier', async () => {
    const { service, ai, sessions, actions } = setup([done('ok')]);
    sessions.turns.mockResolvedValueOnce([
      { role: 'user', content: 'Put these up 10%' },
      { role: 'assistant', content: 'Check the card.', logId: 'log-0' },
    ] as any);
    actions.cardsForLogs.mockResolvedValueOnce(
      new Map([
        [
          'log-0',
          [{ id: 'a1', title: 'Raise prices by 10%', status: 'cancelled' }],
        ],
      ]),
    );
    await service.chat(COMPANY, STORE, USER, [], 'Did it work?');
    expect((ai.stream.mock.calls[0][1] as any).history).toEqual([
      { role: 'user', content: 'Put these up 10%' },
      {
        role: 'assistant',
        content:
          'Check the card.\n\n[Change card "Raise prices by 10%": cancelled by the merchant; nothing changed]',
      },
    ]);
  });

  it('getChat() shows each reply with its cards as they stand', async () => {
    const { service, sessions, actions } = setup();
    sessions.turns.mockResolvedValueOnce([
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'a', logId: 'log-0' },
    ] as any);
    const card = { id: 'a1', title: 'T', status: 'confirmed' };
    actions.cardsForLogs.mockResolvedValueOnce(new Map([['log-0', [card]]]));
    const chat = await service.getChat(COMPANY, STORE, USER, 'chat-1');
    expect(actions.cardsForLogs).toHaveBeenCalledWith(['log-0']);
    expect(chat.turns[1]).toMatchObject({ logId: 'log-0', actions: [card] });
  });

  it('rates the turn on its log', async () => {
    const { service, log } = setup();
    expect(await service.rateMessage(COMPANY, 'log-1', 'good')).toBe(true);
    expect(log.rate).toHaveBeenCalledWith(COMPANY, 'log-1', 'good');
  });
});

describe('titleFrom', () => {
  it('puts the question on one line', () => {
    expect(titleFrom('  What sold\n\nbest   this week? ')).toBe(
      'What sold best this week?',
    );
  });

  it('cuts a long question at a word, with an ellipsis', () => {
    const long = `${'word '.repeat(40)}end`;
    const title = titleFrom(long);
    expect(title.length).toBeLessThanOrEqual(101);
    expect(title.endsWith('word…')).toBe(true);
  });
});
