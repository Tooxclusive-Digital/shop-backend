import { StorefrontChatController } from '../storefront-chat.controller';

/**
 * GET /storefront/chat/agent: the website shows the agent's chat only when
 * it can pay for replies, except to a visitor already in an open chat.
 */
describe('StorefrontChatController agent', () => {
  const agent = {
    name: 'Temi',
    persona: 'woman',
    avatarUrl: null,
    greeting: null,
    selling: { helpMeChoose: true, askContact: false },
  };

  function setup(conversation: { status: string } | null, shown = true) {
    const conversations = {
      findByVisitorToken: jest.fn(async () => conversation),
    };
    const live = { shownOnWeb: jest.fn(async () => (shown ? agent : null)) };
    const controller = new StorefrontChatController(
      conversations as never,
      live as never,
      { emit: jest.fn() } as never,
    );
    return { controller, conversations, live };
  }

  it('asks without a chat when the visitor has no token', async () => {
    const { controller, conversations, live } = setup(null);
    await controller.agent('c1', 's1', undefined);
    expect(conversations.findByVisitorToken).not.toHaveBeenCalled();
    expect(live.shownOnWeb).toHaveBeenCalledWith('c1', 's1', { inChat: false });
  });

  it("counts the visitor's open chat, and only an open one", async () => {
    const open = setup({ status: 'open' });
    await open.controller.agent('c1', 's1', 'tok');
    expect(open.live.shownOnWeb).toHaveBeenCalledWith('c1', 's1', {
      inChat: true,
    });

    const closed = setup({ status: 'closed' });
    await closed.controller.agent('c1', 's1', 'tok');
    expect(closed.live.shownOnWeb).toHaveBeenCalledWith('c1', 's1', {
      inChat: false,
    });
  });

  it('says live: false when the chat is not shown', async () => {
    const { controller } = setup(null, false);
    expect(await controller.agent('c1', 's1', undefined)).toEqual({
      live: false,
    });
  });

  it('introduces the agent when it is', async () => {
    const { controller } = setup(null);
    expect(await controller.agent('c1', 's1', undefined)).toMatchObject({
      live: true,
      name: 'Temi',
      helpMeChoose: true,
    });
  });
});

/**
 * POST /storefront/chat/messages: the agent answers its own chats; in a
 * chat someone on the team has taken, that person is told.
 */
describe('StorefrontChatController messages', () => {
  function setup(conversation: Record<string, unknown>) {
    const chat = {
      id: 'conv1',
      companyId: 'c1',
      storeId: 's1',
      status: 'open',
      handledBy: 'agent',
      assignedUserId: null,
      ...conversation,
    };
    const conversations = {
      findByVisitorToken: jest.fn(async () => chat),
      addMessage: jest.fn(async () => ({
        id: 'm1',
        author: 'customer',
        body: 'is it in stock?',
        createdAt: new Date(),
      })),
    };
    const live = { queueReply: jest.fn(async () => undefined) };
    const events = { emit: jest.fn() };
    const controller = new StorefrontChatController(
      conversations as never,
      live as never,
      events as never,
    );
    return { controller, live, events };
  }

  it("queues the agent's reply in a chat it answers", async () => {
    const { controller, live, events } = setup({});
    await controller.send('s1', 'tok', { text: 'is it in stock?' } as never);
    expect(live.queueReply).toHaveBeenCalledWith('conv1', 'm1');
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('tells whoever has the chat when the customer writes', async () => {
    const { controller, live, events } = setup({
      handledBy: 'team',
      assignedUserId: 'u7',
    });
    await controller.send('s1', 'tok', { text: 'is it in stock?' } as never);
    expect(live.queueReply).not.toHaveBeenCalled();
    expect(events.emit).toHaveBeenCalledWith('chat.customer_replied', {
      companyId: 'c1',
      storeId: 's1',
      conversationId: 'conv1',
      userId: 'u7',
    });
  });

  it('shows it typing while something is unanswered, and only then', async () => {
    for (const [chat, waiting, live, typing] of [
      [{}, true, true, true],
      [{}, false, true, false],
      [{}, true, false, false],
      [{ handledBy: 'team' }, true, true, false],
    ] as const) {
      const conversations = {
        findByVisitorToken: jest.fn(async () => ({
          id: 'conv1',
          status: 'open',
          handledBy: 'agent',
          ...chat,
        })),
        messagesAfter: jest.fn(async () => []),
        awaitsReply: jest.fn(async () => waiting),
      };
      const controller = new StorefrontChatController(
        conversations as never,
        { liveOn: jest.fn(async () => (live ? {} : null)) } as never,
        { emit: jest.fn() } as never,
      );
      expect(
        await controller.messages('c1', 's1', 'tok', {} as never),
      ).toMatchObject({ typing });
    }
  });

  it('tells nobody again while a handover waits for anyone to take it', async () => {
    const { controller, events } = setup({ handledBy: 'team' });
    await controller.send('s1', 'tok', { text: 'hello?' } as never);
    expect(events.emit).not.toHaveBeenCalled();
  });
});
