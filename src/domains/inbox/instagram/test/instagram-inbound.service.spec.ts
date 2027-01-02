import {
  ECHO_WAIT_MS,
  InstagramInboundService,
} from '../instagram-inbound.service';
import { InstagramGraphError } from '../instagram-graph';

const ACCOUNT = '1784';
const CUSTOMER = '77';
const channel = {
  id: 'ch1',
  companyId: 'c1',
  storeId: 's1',
  kind: 'instagram',
  externalAccountId: ACCOUNT,
  status: 'connected',
};

const chatOf = (over: object = {}) => ({
  id: 'conv1',
  companyId: 'c1',
  storeId: 's1',
  channel: 'instagram',
  channelId: 'ch1',
  externalContactId: CUSTOMER,
  contactHandle: 'ada.o',
  contactName: null,
  status: 'open',
  handledBy: 'agent',
  assignedUserId: null,
  handedOverAt: null,
  ...over,
});

function setup(
  opts: {
    channel?: object | null;
    chat?: object;
    started?: boolean;
    agentOn?: boolean;
    saved?: object | null;
    teamReplied?: boolean;
    sentByUs?: boolean;
    unsent?: Array<{ body: string }>;
    customer?: () => Promise<unknown>;
  } = {},
) {
  const chat = chatOf(opts.chat);
  const message = { id: 'm1', attachments: null as object[] | null };
  const channels = {
    byAccount: jest.fn(async () =>
      opts.channel === undefined ? channel : opts.channel,
    ),
    get: jest.fn(async () => channel),
    token: jest.fn(() => 'tok'),
    needsReconnect: jest.fn(async () => undefined),
  };
  const conversations = {
    get: jest.fn(async () => chat),
    byExternalId: jest.fn(async () => opts.saved ?? null),
    channelChat: jest.fn(async () => ({
      conversation: chat,
      started: !!opts.started,
    })),
    addExternal: jest.fn(async (_c: unknown, m: { attachments: object[] }) => ({
      ...message,
      attachments: m.attachments.length ? m.attachments : null,
    })),
    addMessage: jest.fn(async () => ({ id: 'event1' })),
    restart: jest.fn(async (_id: string, handledBy: string) =>
      chatOf({ handledBy }),
    ),
    teamRepliedSince: jest.fn(async () => !!opts.teamReplied),
    leaveToTeam: jest.fn(async () => undefined),
    answeredElsewhere: jest.fn(async () => undefined),
    unsend: jest.fn(async () => ['companies/c1/chats/conv1/a.jpg']),
    unsentReplies: jest.fn(async () => opts.unsent ?? []),
    setContact: jest.fn(async () => undefined),
  };
  const live = {
    liveOn: jest.fn(async () =>
      opts.agentOn === false ? null : { name: 'Temi' },
    ),
    queueReply: jest.fn(async () => undefined),
  };
  const graph = {
    customer: jest.fn(
      opts.customer ?? (async () => ({ name: 'Ada Obi', username: 'ada.o' })),
    ),
  };
  const media = { remove: jest.fn(async () => undefined) };
  const events = { emit: jest.fn() };
  const redis = { get: jest.fn(async () => (opts.sentByUs ? '1' : null)) };
  const queue = { add: jest.fn(), client: Promise.resolve(redis) };
  const service = new InstagramInboundService(
    channels as never,
    conversations as never,
    live as never,
    graph as never,
    media as never,
    events as never,
    queue as never,
  );
  return { service, channels, conversations, live, media, events, queue };
}

const wrote = (message: object = {}) => ({
  accountId: ACCOUNT,
  events: [
    {
      sender: { id: CUSTOMER },
      recipient: { id: ACCOUNT },
      timestamp: 1_798_884_000_000,
      message: { mid: 'mid1', text: 'is it in stock?', ...message },
    },
  ],
});

const echo = (message: object = {}) => ({
  sender: { id: ACCOUNT },
  recipient: { id: CUSTOMER },
  timestamp: 1_798_884_000_000,
  message: { mid: 'mid9', text: 'Yes we do', is_echo: true, ...message },
});

describe('a customer writing on Instagram', () => {
  beforeEach(() => {
    process.env.META_APP_ID = 'app1';
  });

  it("lands in the store's chat with them, and the agent answers", async () => {
    const { service, conversations, live, channels } = setup({ started: true });
    await service.handle(wrote(), false);
    expect(channels.byAccount).toHaveBeenCalledWith(ACCOUNT);
    expect(conversations.channelChat).toHaveBeenCalledWith(
      channel,
      CUSTOMER,
      'agent',
    );
    expect(conversations.addExternal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv1' }),
      expect.objectContaining({
        author: 'customer',
        body: 'is it in stock?',
        externalId: 'mid1',
        sentAt: new Date(1_798_884_000_000),
      }),
    );
    expect(live.queueReply).toHaveBeenCalledWith('conv1', 'm1');
  });

  it('goes nowhere when no store has connected the account', async () => {
    const { service, conversations } = setup({ channel: null });
    await service.handle(wrote(), false);
    expect(conversations.addExternal).not.toHaveBeenCalled();
  });

  it('waits for the team, quietly, when the agent is off for Instagram', async () => {
    const fresh = setup({
      agentOn: false,
      started: true,
      chat: { handledBy: 'team' },
    });
    await fresh.service.handle(wrote(), false);
    expect(fresh.conversations.channelChat).toHaveBeenCalledWith(
      channel,
      CUSTOMER,
      'team',
    );
    expect(fresh.live.queueReply).not.toHaveBeenCalled();
    expect(fresh.events.emit).not.toHaveBeenCalled();

    const theirs = setup({ agentOn: false });
    await theirs.service.handle(wrote(), false);
    expect(theirs.conversations.leaveToTeam).toHaveBeenCalledWith('conv1');
  });

  it('is saved once, however often Meta sends it', async () => {
    const saved = { id: 'm1', conversationId: 'conv1', attachments: null };
    const resent = setup({ saved });
    await resent.service.handle(wrote(), false);
    expect(resent.conversations.addExternal).not.toHaveBeenCalled();
    expect(resent.live.queueReply).not.toHaveBeenCalled();

    // Our own second try, after failing part-way: the reply still follows.
    const again = setup({ saved });
    await again.service.handle(wrote(), true);
    expect(again.conversations.addExternal).not.toHaveBeenCalled();
    expect(again.live.queueReply).toHaveBeenCalledWith('conv1', 'm1');
  });

  it('tells whoever has the chat', async () => {
    const { service, events, live } = setup({
      chat: { handledBy: 'team', assignedUserId: 'u7' },
    });
    await service.handle(wrote(), false);
    expect(live.queueReply).not.toHaveBeenCalled();
    expect(events.emit).toHaveBeenCalledWith('chat.customer_replied', {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      userId: 'u7',
    });
  });

  it('opens a closed chat again, and takes up one nobody ever answered', async () => {
    const closed = setup({ chat: { status: 'closed', handledBy: 'team' } });
    await closed.service.handle(wrote(), false);
    expect(closed.conversations.restart).toHaveBeenCalledWith('conv1', 'agent');
    expect(closed.live.queueReply).toHaveBeenCalled();

    // The agent was off when they first wrote, and is on now.
    const unclaimed = setup({ chat: { handledBy: 'team' } });
    await unclaimed.service.handle(wrote(), false);
    expect(unclaimed.conversations.restart).toHaveBeenCalledWith(
      'conv1',
      'agent',
    );

    for (const opts of [
      { chat: { handledBy: 'team' }, teamReplied: true },
      { chat: { handledBy: 'team', handedOverAt: new Date() } },
      { chat: { handledBy: 'team', assignedUserId: 'u7' } },
    ]) {
      const theirs = setup(opts);
      await theirs.service.handle(wrote(), false);
      expect(theirs.conversations.restart).not.toHaveBeenCalled();
      expect(theirs.live.queueReply).not.toHaveBeenCalled();
    }
  });

  it('has its photos copied, and its name looked up once', async () => {
    const { service, queue } = setup({ chat: { contactHandle: null } });
    await service.handle(
      wrote({
        attachments: [{ type: 'image', payload: { url: 'https://x/1.jpg' } }],
      }),
      false,
    );
    expect(queue.add).toHaveBeenCalledWith(
      'media',
      { messageId: 'm1' },
      expect.anything(),
    );
    expect(queue.add).toHaveBeenCalledWith(
      'contact',
      { conversationId: 'conv1' },
      expect.objectContaining({ jobId: 'contact-conv1' }),
    );
  });

  it('can take a message back, files and all', async () => {
    const { service, conversations, media } = setup();
    await service.handle(wrote({ is_deleted: true, text: undefined }), false);
    expect(conversations.unsend).toHaveBeenCalledWith('ch1', 'mid1');
    expect(media.remove).toHaveBeenCalledWith([
      'companies/c1/chats/conv1/a.jpg',
    ]);
    expect(conversations.addExternal).not.toHaveBeenCalled();
  });

  it('works without a name when Meta gives none', async () => {
    const known = setup({ chat: { contactHandle: null } });
    await known.service.fetchContact('conv1');
    expect(known.conversations.setContact).toHaveBeenCalledWith('conv1', {
      name: 'Ada Obi',
      handle: 'ada.o',
    });

    const refuses = (kind: 'refused' | 'token') => async () => {
      throw new InstagramGraphError(kind, 1, null, 'no');
    };
    const unknown = setup({
      chat: { contactHandle: null },
      customer: refuses('refused'),
    });
    await unknown.service.fetchContact('conv1');
    expect(unknown.channels.needsReconnect).not.toHaveBeenCalled();

    const dead = setup({
      chat: { contactHandle: null },
      customer: refuses('token'),
    });
    await dead.service.fetchContact('conv1');
    expect(dead.channels.needsReconnect).toHaveBeenCalled();
  });
});

describe("the account's own messages", () => {
  beforeEach(() => {
    process.env.META_APP_ID = 'app1';
  });

  const received = '2027-01-02T10:00:00.000Z';
  const later = (message: object = {}) => ({
    accountId: ACCOUNT,
    event: echo(message),
    receivedAt: received,
  });

  it('are ours when our app sent them', async () => {
    for (const [message, opts] of [
      [{ app_id: 'app1' }, {}],
      [{}, { sentByUs: true }],
    ] as const) {
      const { service, queue, conversations } = setup(opts);
      await service.handle(
        { accountId: ACCOUNT, events: [echo(message)] },
        false,
      );
      expect(queue.add).not.toHaveBeenCalled();
      expect(conversations.addExternal).not.toHaveBeenCalled();
    }
  });

  it('otherwise wait a moment before they count as the merchant’s', async () => {
    const { service, queue, conversations } = setup();
    await service.handle({ accountId: ACCOUNT, events: [echo()] }, false);
    expect(queue.add).toHaveBeenCalledWith(
      'echo',
      expect.objectContaining({ accountId: ACCOUNT }),
      expect.objectContaining({ delay: ECHO_WAIT_MS }),
    );
    expect(conversations.addExternal).not.toHaveBeenCalled();
  });

  it('are saved as the team’s, and the agent leaves the chat', async () => {
    const { service, conversations } = setup();
    await service.handleEcho(later());
    expect(conversations.addExternal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv1' }),
      expect.objectContaining({
        author: 'staff',
        body: 'Yes we do',
        externalId: 'mid9',
        receivedAt: new Date(received),
      }),
    );
    expect(conversations.answeredElsewhere).toHaveBeenCalledWith('conv1');
    expect(conversations.addMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        author: 'system',
        body: 'Someone replied from the Instagram app, so Temi stopped answering.',
      }),
    );
  });

  it('are left alone when they turn out to be ours after all', async () => {
    for (const opts of [
      { sentByUs: true },
      { saved: { id: 'm1' } },
      // Still marked as sending: one part of a longer reply.
      { unsent: [{ body: 'Yes we do. Here is the link.' }] },
    ]) {
      const { service, conversations } = setup(opts);
      await service.handleEcho(later());
      expect(conversations.addExternal).not.toHaveBeenCalled();
      expect(conversations.answeredElsewhere).not.toHaveBeenCalled();
    }
  });

  it("don't announce anything in a chat the team already had", async () => {
    const { service, conversations } = setup({ chat: { handledBy: 'team' } });
    await service.handleEcho(later());
    expect(conversations.addExternal).toHaveBeenCalled();
    expect(conversations.addMessage).not.toHaveBeenCalled();
  });
});
