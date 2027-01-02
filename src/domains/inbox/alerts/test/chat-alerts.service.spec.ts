import {
  ChatAlertsService,
  QUIET_WAIT_MS,
  holdingMessage,
  ownerOf,
  reasonInWords,
} from '../chat-alerts.service';

const HANDED = new Date('2026-11-19T10:00:00Z');

/** Enough of drizzle for the store's name and "told a moment ago". */
function fakeDb(rows: { storeName: string; recentlyAlerted: boolean }) {
  return {
    select: (shape: Record<string, unknown>) => {
      const result =
        'name' in shape
          ? [{ name: rows.storeName }]
          : rows.recentlyAlerted
            ? [{ id: 'n1' }]
            : [];
      const q: any = {
        from: () => q,
        where: () => q,
        orderBy: () => q,
        limit: async () => result,
      };
      return q;
    },
  };
}

function setup(
  opts: {
    chat?: Record<string, unknown>;
    replied?: boolean;
    claim?: boolean;
    live?: boolean;
    agent?: Record<string, unknown> | null;
    recentlyAlerted?: boolean;
  } = {},
) {
  const chat = {
    id: 'conv1',
    companyId: 'c1',
    storeId: 's1',
    channel: 'web',
    status: 'open',
    handledBy: 'team',
    handedOverAt: HANDED,
    handoverReason: "It couldn't tell which size fits 6x7.",
    handoverKind: 'cant_answer',
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    ...opts.chat,
  };
  const thread = {
    conversation: chat,
    customer: { name: 'Ada Obi', email: 'ada@example.com', phone: null },
    messages: [
      {
        id: 'm1',
        direction: 'in',
        author: 'customer',
        body: 'do you have duvets for a 6x7 bed?',
        staffName: null,
      },
      {
        id: 'm2',
        direction: 'out',
        author: 'agent',
        body: "I've asked the team which fits.",
        staffName: null,
      },
    ],
  };
  const conversations = {
    thread: jest.fn(async () => thread),
    get: jest.fn(async () => chat),
    teamRepliedSince: jest.fn(async () => !!opts.replied),
    claimAlert: jest.fn(async () => opts.claim ?? true),
    addMessage: jest.fn(async () => ({ id: 'out1' })),
  };
  const notifications = { create: jest.fn(async () => ({})) };
  const preferences = {
    storeEmailRecipients: jest.fn(async () => ['shop@ivorylane.example']),
  };
  const email = { send: jest.fn(async () => undefined) };
  const agent =
    opts.agent === undefined
      ? { name: 'Temi', ownerReference: 'the team', tone: 'warm' }
      : opts.agent;
  const settings = { get: jest.fn(async () => agent) };
  const live = {
    liveOn: jest.fn(async () => (opts.live === false ? null : agent)),
  };
  const queue = { add: jest.fn(async () => ({})) };
  const service = new ChatAlertsService(
    fakeDb({
      storeName: 'Ivory Lane',
      recentlyAlerted: !!opts.recentlyAlerted,
    }) as never,
    conversations as never,
    notifications as never,
    preferences as never,
    email as never,
    settings as never,
    live as never,
    queue as never,
  );
  return {
    service,
    conversations,
    notifications,
    preferences,
    email,
    queue,
    live,
  };
}

describe('ChatAlertsService', () => {
  it('tells everyone who can see Chats at a handover, with what was asked and why', async () => {
    const { service, notifications, queue } = setup();
    await service.handedOver({
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
    });
    expect(notifications.create).toHaveBeenCalledWith({
      companyId: 'c1',
      storeId: 's1',
      userId: null,
      type: 'chat_needs_you',
      title: 'Ada Obi needs you',
      body: '"do you have duvets for a 6x7 bed?" Temi couldn\'t tell which size fits 6x7.',
      data: { conversationId: 'conv1' },
      // No push: the app has no Chats (Tyler, 2026-11-19).
      channel: 'in_app',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'waiting',
      { conversationId: 'conv1', handedOverAt: HANDED.toISOString() },
      expect.objectContaining({
        delay: QUIET_WAIT_MS,
        jobId: `waiting-conv1-${HANDED.getTime()}`,
      }),
    );
  });

  it('five minutes on, emails the store and tells the customer the team will reply', async () => {
    const { service, preferences, email, conversations } = setup();
    await service.stillWaiting('conv1', HANDED);
    expect(preferences.storeEmailRecipients).toHaveBeenCalledWith(
      's1',
      'chats',
    );
    expect(email.send).toHaveBeenCalledWith(
      ['shop@ivorylane.example'],
      expect.objectContaining({
        storeName: 'Ivory Lane',
        agentName: 'Temi',
        customerName: 'Ada Obi',
        contactEmail: 'ada@example.com',
        reason: "Temi couldn't tell which size fits 6x7.",
        messages: [
          { from: 'Ada Obi', text: 'do you have duvets for a 6x7 bed?' },
          { from: 'Temi', text: "I've asked the team which fits." },
        ],
        chatUrl: expect.stringContaining('/chats?c=conv1'),
      }),
    );
    expect(conversations.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv1' }),
      {
        author: 'agent',
        body: "Sorry for the wait. I've asked the Ivory Lane team, and they'll reply here as soon as they can.",
      },
    );
  });

  it('does nothing once the team has replied, or the chat has moved on', async () => {
    for (const opts of [
      { replied: true },
      { chat: { status: 'closed' } },
      { chat: { handledBy: 'agent' } },
      // Handed back and over again: that handover has its own check.
      { chat: { handedOverAt: new Date('2026-11-19T11:00:00Z') } },
    ]) {
      const { service, email, conversations } = setup(opts);
      await service.stillWaiting('conv1', HANDED);
      expect(email.send).not.toHaveBeenCalled();
      expect(conversations.addMessage).not.toHaveBeenCalled();
    }
  });

  it('sends each only once, however often the check runs', async () => {
    const { service, email, conversations } = setup({ claim: false });
    await service.stillWaiting('conv1', HANDED);
    expect(email.send).not.toHaveBeenCalled();
    expect(conversations.addMessage).not.toHaveBeenCalled();
  });

  it("doesn't speak for an agent that isn't answering, but still emails", async () => {
    const { service, email, conversations } = setup({ live: false });
    await service.stillWaiting('conv1', HANDED);
    expect(email.send).toHaveBeenCalled();
    expect(conversations.addMessage).not.toHaveBeenCalled();
  });

  it("asks about the chat's own channel, and keeps to Instagram's 24 hours", async () => {
    const hoursAgo = (n: number) => new Date(Date.now() - n * 60 * 60 * 1000);
    const open = setup({
      chat: { channel: 'instagram', lastInboundAt: hoursAgo(1) },
    });
    await open.service.stillWaiting('conv1', HANDED);
    expect(open.live.liveOn).toHaveBeenCalledWith('c1', 's1', 'instagram');
    expect(open.conversations.addMessage).toHaveBeenCalled();

    const late = setup({
      chat: { channel: 'instagram', lastInboundAt: hoursAgo(25) },
    });
    await late.service.stillWaiting('conv1', HANDED);
    expect(late.email.send).toHaveBeenCalled();
    expect(late.conversations.addMessage).not.toHaveBeenCalled();
  });

  it('tells whoever has the chat when the customer writes, not every time', async () => {
    const told = setup();
    await told.service.customerReplied({
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      userId: 'u7',
    });
    expect(told.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u7',
        type: 'chat_customer_replied',
        title: 'Ada Obi replied',
        body: '"do you have duvets for a 6x7 bed?"',
        channel: 'in_app',
      }),
    );

    const again = setup({ recentlyAlerted: true });
    await again.service.customerReplied({
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      userId: 'u7',
    });
    expect(again.notifications.create).not.toHaveBeenCalled();
  });

  it('words the holding message by why the chat waits, and the tone', () => {
    expect(holdingMessage('needs_person', 'my boss', true)).toBe(
      "Thank you for your patience. My boss has your message and will reply here. If it's about an order, the order number (and a photo if something's wrong) will help them.",
    );
    expect(ownerOf({ ownerReference: 'the team' }, 'Ivory Lane')).toBe(
      'the Ivory Lane team',
    );
    expect(ownerOf({ ownerReference: 'Ada' }, 'Ivory Lane')).toBe('Ada');
    expect(reasonInWords(null, 'Temi')).toBe('Temi passed the chat to you.');
    expect(reasonInWords('The customer asked for a person.', 'Temi')).toBe(
      'The customer asked for a person.',
    );
  });
});
