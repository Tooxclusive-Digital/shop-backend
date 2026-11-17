/// <reference types="jest" />
import { ServiceUnavailableException } from '@nestjs/common';
import { AssistantChatService } from '../services/assistant-chat.service';
import { ASSISTANT_TOOL_SCHEMAS } from '../services/assistant-tools.service';
import { toolsFor } from '../services/assistant-tool-access';
import { verifyTurnContext } from 'src/infrastructure/ai-service/turn-context';

const KEY = 'shared-key';
const COMPANY = 'c0000000-0000-4000-8000-000000000001';
const STORE = 's0000000-0000-4000-8000-000000000002';
const USER = 'u0000000-0000-4000-8000-000000000003';
async function* events(...list: Record<string, unknown>[]) {
  for (const e of list) yield e;
}

function setup(stream: Record<string, unknown>[] = []) {
  const ai = {
    stream: jest.fn((_path: string, _body: unknown) => events(...stream)),
  };
  const history = {
    get: jest.fn(async () => [{ role: 'user', content: 'earlier' }]),
    append: jest.fn(async () => undefined),
    updateFeedback: jest.fn(),
  };
  const log = {
    log: jest.fn(async () => 'log-1'),
    getGoodExamples: jest.fn(async () => [
      { userMessage: 'q', assistantReply: 'a' },
    ]),
    rate: jest.fn(),
  };
  const config = {
    get: (k: string) => (k === 'AI_SERVICE_KEY' ? KEY : undefined),
  };
  const service = new AssistantChatService(
    config as any,
    ai as any,
    history as any,
    log as any,
  );
  return { service, ai, history, log };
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
    expect(body.tools).toEqual(toolsFor([]));
    // Someone with no permissions never gets every tool.
    expect(toolsFor([]).length).toBeLessThan(ASSISTANT_TOOL_SCHEMAS.length);
    expect(body.limited).toBe(true);
  });

  it('gives a limited role no good examples (they hold real figures)', async () => {
    const { service, ai, log } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, [], 'Hi');
    const body = ai.stream.mock.calls[0][1] as any;
    expect(body.goodExamples).toEqual([]);
    expect(log.getGoodExamples).not.toHaveBeenCalled();
  });

  it('sends the history and signs a turn context from the authenticated request', async () => {
    const { service, ai } = setup([done('ok')]);
    await service.chat(COMPANY, STORE, USER, ['orders.read'], 'Hi', 'mobile', {
      page: 'orders_list',
    });
    const [path, body] = ai.stream.mock.calls[0] as any;
    expect(path).toBe('/assistant/chat');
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

  it('chat() returns the final reply, then logs it with its tool calls and model, and saves history', async () => {
    const toolCalls = [{ name: 'get_recent_orders', args: {}, result: [] }];
    const { service, log, history } = setup([
      done('Two orders today.', toolCalls),
    ]);
    const out = await service.chat(
      COMPANY,
      STORE,
      USER,
      [],
      'How many orders?',
    );
    expect(out).toEqual({ message: 'Two orders today.', logId: 'log-1' });
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({
        assistantReply: 'Two orders today.',
        toolCalls,
        model: 'gpt-4o-mini',
        userMessage: 'How many orders?',
      }),
    );
    expect(history.append).toHaveBeenCalledWith(COMPANY, STORE, USER, [
      { role: 'user', content: 'How many orders?' },
      { role: 'assistant', content: 'Two orders today.', logId: 'log-1' },
    ]);
  });

  it('chatStream() relays tokens and the correction, then gives the logId last', async () => {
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
      { logId: 'log-1' },
    ]);
    expect((ai.stream.mock.calls[0][1] as any).stream).toBe(true);
    expect(log.log).toHaveBeenCalledWith(
      expect.objectContaining({
        assistantReply: 'Latest is [ORD-1](/sales/orders/o1)',
        toolCalls: null,
      }),
    );
  });

  it('is a 503 when shop-ai reports an error or ends without an answer', async () => {
    const failing = setup([{ error: 'model down' }]);
    await expect(
      failing.service.chat(COMPANY, STORE, USER, [], 'Hi'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const empty = setup([]);
    await expect(
      collect(empty.service.chatStream(COMPANY, STORE, USER, [], 'Hi')),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(failing.log.log).not.toHaveBeenCalled();
  });
});
