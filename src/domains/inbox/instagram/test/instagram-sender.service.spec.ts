import { InstagramGraphError, type GraphErrorKind } from '../instagram-graph';
import { InstagramSenderService, NOT_SENT } from '../instagram-sender.service';

const LONG = 'The oak bed frame comes in queen and king sizes. '
  .repeat(30)
  .trim();

const reply = (over: object = {}) => ({
  id: 'r1',
  author: 'agent',
  body: 'Yes, it is in stock.',
  ...over,
});

function setup(
  opts: {
    replies?: object[];
    chat?: object;
    channel?: object | null;
    send?: Array<string | GraphErrorKind>;
    locked?: boolean;
    partsSent?: number;
  } = {},
) {
  const store = new Map<string, string>();
  if (opts.partsSent) {
    store.set('instagram:parts:r1', String(opts.partsSent));
  }
  const redis = {
    set: jest.fn(async (key: string, value: string | number, ...rest) => {
      if (rest.includes('NX') && opts.locked) return null;
      store.set(key, String(value));
      return 'OK';
    }),
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    del: jest.fn(async (key: string) => Number(store.delete(key))),
  };
  const queue = { add: jest.fn(), client: Promise.resolve(redis) };
  const conversation = {
    id: 'conv1',
    companyId: 'c1',
    storeId: 's1',
    channel: 'instagram',
    channelId: 'ch1',
    externalContactId: '77',
    handledBy: 'agent',
    lastInboundAt: new Date(Date.now() - 60_000),
    ...opts.chat,
  };
  const conversations = {
    unsentReplies: jest.fn(async () => opts.replies ?? [reply()]),
    get: jest.fn(async () => conversation),
    markSent: jest.fn(async () => undefined),
    markFailed: jest.fn(async () => undefined),
    handOver: jest.fn(async () => undefined),
    leaveToTeam: jest.fn(async () => undefined),
  };
  const channels = {
    get: jest.fn(async () =>
      opts.channel === undefined
        ? { id: 'ch1', externalAccountId: '1784', status: 'connected' }
        : opts.channel,
    ),
    token: jest.fn(() => 'tok'),
    needsReconnect: jest.fn(async () => undefined),
  };
  const answers = [...(opts.send ?? [])];
  const graph = {
    sendText: jest.fn(
      async (_token: string, _from: string, _to: string, _text: string) => {
        const next = answers.shift() ?? 'mid1';
        if (next in NOT_SENT) {
          throw new InstagramGraphError(
            next as GraphErrorKind,
            null,
            null,
            'refused',
          );
        }
        return next;
      },
    ),
  };
  const service = new InstagramSenderService(
    conversations as never,
    channels as never,
    graph as never,
    queue as never,
  );
  return { service, conversations, channels, graph, queue, redis, store };
}

describe('InstagramSenderService', () => {
  it('sends a reply as the account and marks it sent', async () => {
    const { service, graph, conversations, store } = setup();
    await service.deliver('conv1', false);
    expect(graph.sendText).toHaveBeenCalledWith(
      'tok',
      '1784',
      '77',
      'Yes, it is in stock.',
    );
    expect(conversations.markSent).toHaveBeenCalledWith('r1', 'mid1');
    // Remembered, to know its echo; the lock is let go.
    expect([...store.keys()]).toEqual([
      expect.stringMatching(/^instagram:sent:/),
    ]);
  });

  it('sends a long one in parts, in order', async () => {
    const { service, graph, conversations } = setup({
      replies: [reply({ body: LONG })],
      send: ['mid1', 'mid2'],
    });
    await service.deliver('conv1', false);
    const parts = graph.sendText.mock.calls.map((c) => c[3]);
    expect(parts.length).toBe(2);
    expect(parts.join(' ')).toBe(LONG);
    expect(conversations.markSent).toHaveBeenCalledWith('r1', 'mid1');
  });

  it("tries again after Meta's own trouble, without repeating a part", async () => {
    const first = setup({
      replies: [reply({ body: LONG })],
      send: ['mid1', 'retry'],
    });
    await expect(first.service.deliver('conv1', false)).rejects.toThrow();
    expect(first.conversations.markFailed).not.toHaveBeenCalled();
    expect(first.store.get('instagram:parts:r1')).toBe('1');

    const second = setup({ replies: [reply({ body: LONG })], partsSent: 1 });
    await second.service.deliver('conv1', false);
    expect(second.graph.sendText).toHaveBeenCalledTimes(1);
    expect(LONG.endsWith(second.graph.sendText.mock.calls[0][3])).toBe(true);
    expect(second.conversations.markSent).toHaveBeenCalled();
  });

  it('gives up on the last try, and passes the chat to the team', async () => {
    const { service, conversations } = setup({ send: ['retry'] });
    await service.deliver('conv1', true);
    expect(conversations.markFailed).toHaveBeenCalledWith('r1', NOT_SENT.retry);
    expect(conversations.handOver).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv1' }),
      expect.stringContaining("couldn't be sent"),
      'needs_person',
    );
  });

  it('a refused token marks the account, and nothing more is tried', async () => {
    const { service, graph, channels, conversations } = setup({
      replies: [reply(), reply({ id: 'r2' })],
      send: ['token'],
    });
    await service.deliver('conv1', false);
    expect(channels.needsReconnect).toHaveBeenCalledTimes(1);
    expect(graph.sendText).toHaveBeenCalledTimes(1);
    expect(conversations.markFailed).toHaveBeenCalledWith('r1', NOT_SENT.token);
    expect(conversations.markFailed).toHaveBeenCalledWith('r2', NOT_SENT.token);
    // The account has its own alert, so the chat isn't a second one.
    expect(conversations.handOver).not.toHaveBeenCalled();
    expect(conversations.leaveToTeam).toHaveBeenCalledWith('conv1');
  });

  it('only a refused token does', async () => {
    for (const kind of [
      'window',
      'access_off',
      'other_app',
      'unavailable',
      'refused',
    ] as const) {
      const { service, channels, conversations } = setup({
        send: [kind],
        replies: [reply({ author: 'staff' })],
      });
      await service.deliver('conv1', false);
      expect(channels.needsReconnect).not.toHaveBeenCalled();
      expect(conversations.markFailed).toHaveBeenCalledWith(
        'r1',
        NOT_SENT[kind],
      );
      // The person who wrote it sees that it failed.
      expect(conversations.handOver).not.toHaveBeenCalled();
    }
  });

  it("doesn't ask Meta once the 24 hours are up, or the account is gone", async () => {
    const late = setup({
      chat: { lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    await late.service.deliver('conv1', false);
    expect(late.graph.sendText).not.toHaveBeenCalled();
    expect(late.conversations.markFailed).toHaveBeenCalledWith(
      'r1',
      NOT_SENT.window,
    );

    for (const channel of [
      null,
      { id: 'ch1', externalAccountId: '1784', status: 'disconnected' },
    ]) {
      const gone = setup({ channel });
      await gone.service.deliver('conv1', false);
      expect(gone.graph.sendText).not.toHaveBeenCalled();
      expect(gone.conversations.markFailed).toHaveBeenCalledWith(
        'r1',
        NOT_SENT.token,
      );
    }
  });

  it('waits its turn when the chat is being sent to already', async () => {
    const { service, graph, queue, redis } = setup({ locked: true });
    await service.deliver('conv1', false);
    expect(graph.sendText).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      { conversationId: 'conv1' },
      expect.objectContaining({ delay: expect.any(Number) }),
    );
    // Somebody else's lock.
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('says so when a reply could not even be queued', async () => {
    const { service, queue, conversations } = setup();
    queue.add.mockRejectedValue(new Error('redis is down'));
    await service.replyWritten({
      companyId: 'c1',
      conversationId: 'conv1',
      messageId: 'r1',
    });
    expect(conversations.markFailed).toHaveBeenCalledWith('r1', NOT_SENT.retry);
  });
});
