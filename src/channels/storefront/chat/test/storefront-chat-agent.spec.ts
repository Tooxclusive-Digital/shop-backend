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
