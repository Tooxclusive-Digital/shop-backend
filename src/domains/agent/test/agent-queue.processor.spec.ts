import { AgentQueueProcessor } from '../agent-queue.processor';
import { whereAmI } from '../where-am-i';

function setup(env: Record<string, string | undefined>) {
  const config = { get: (k: string) => env[k] };
  const live = { respond: jest.fn() };
  const processor = new AgentQueueProcessor(live as any, config as any);
  const run = jest.fn(() => new Promise<void>(() => undefined));
  (processor as any)._worker = { run };
  return { processor, run, live };
}

describe('AgentQueueProcessor', () => {
  it('takes agent replies where shop-ai can be reached', () => {
    const { processor, run } = setup({
      AI_SERVICE_URL: 'http://shop-ai.railway.internal:8080',
      AI_SERVICE_KEY: 'k',
    });
    processor.onApplicationBootstrap();
    expect(run).toHaveBeenCalled();
  });

  it("leaves them to another server where it can't", () => {
    for (const env of [
      { AI_SERVICE_URL: 'http://shop-ai.railway.internal:8080' },
      { AI_SERVICE_KEY: 'k' },
      {},
    ]) {
      const { processor, run } = setup(env);
      processor.onApplicationBootstrap();
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('answers a reply job', async () => {
    const { processor, live } = setup({});
    await processor.process({
      name: 'reply',
      data: { conversationId: 'c1' },
    } as any);
    expect(live.respond).toHaveBeenCalledWith('c1');
  });
});

describe('whereAmI', () => {
  it('names the Railway service and environment, then the host', () => {
    expect(
      whereAmI({
        RAILWAY_SERVICE_NAME: 'shop-backend',
        RAILWAY_ENVIRONMENT_NAME: 'production',
      } as any),
    ).toMatch(/^shop-backend \/ production \/ .+/);
  });
});
