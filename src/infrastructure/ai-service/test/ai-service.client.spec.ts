/// <reference types="jest" />
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiServiceClient } from '../ai-service.client';

const settings = (values: Record<string, string | undefined>) =>
  ({ get: (k: string) => values[k] }) as any;

const configured = settings({
  AI_SERVICE_URL: 'http://shop-ai.railway.internal:8080',
  AI_SERVICE_KEY: 'shared-key',
});

function reply(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('AiServiceClient', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as any;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  it('posts the body to shop-ai with the shared key and returns its answer', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { seoTitle: 'T', seoDescription: 'D' }),
    );
    const out = await new AiServiceClient(configured).post(
      '/writing/seo',
      { entityType: 'product', name: 'Mug' },
      'Failed to generate SEO copy',
    );
    expect(out).toEqual({ seoTitle: 'T', seoDescription: 'D' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      'http://shop-ai.railway.internal:8080/writing/seo',
    );
    expect(init.method).toBe('POST');
    expect(init.headers['x-internal-key']).toBe('shared-key');
    expect(JSON.parse(init.body)).toEqual({
      entityType: 'product',
      name: 'Mug',
    });
  });

  it("passes shop-ai's 400 message on, as before the move", async () => {
    fetchMock.mockResolvedValue(
      reply(400, { message: 'name is required for product SEO generation' }),
    );
    await expect(
      new AiServiceClient(configured).post('/writing/seo', {}, 'fallback'),
    ).rejects.toThrow(
      new BadRequestException('name is required for product SEO generation'),
    );
  });

  it("uses the caller's message when a 400 carries a list (validation)", async () => {
    fetchMock.mockResolvedValue(
      reply(400, { message: ['name should not be empty'] }),
    );
    await expect(
      new AiServiceClient(configured).post(
        '/writing/product',
        {},
        'Failed to generate product content',
      ),
    ).rejects.toThrow(
      new BadRequestException('Failed to generate product content'),
    );
  });

  it.each([
    ['answers 500', () => fetchMock.mockResolvedValue(reply(500, {}))],
    [
      'answers 401 (wrong key)',
      () => fetchMock.mockResolvedValue(reply(401, {})),
    ],
    [
      'is unreachable',
      () => fetchMock.mockRejectedValue(new Error('ECONNREFUSED')),
    ],
  ])(
    'is a 503 when shop-ai %s, so the credits are refunded',
    async (_label, arrange) => {
      arrange();
      await expect(
        new AiServiceClient(configured).post('/writing/seo', {}, 'fallback'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );

  it('is a 503 without calling anything when it is not configured', async () => {
    await expect(
      new AiServiceClient(settings({})).post('/writing/seo', {}, 'fallback'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('streams newline-delimited events, even when a line is split across chunks', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      '{"token":"Hel',
      'lo"}\n{"token":" there"}\n{"do',
      'ne":{"reply":"Hello there"}}',
    ];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      body,
    } as unknown as Response);
    const out: Record<string, unknown>[] = [];
    for await (const e of new AiServiceClient(configured).stream(
      '/assistant/chat',
      {},
    )) {
      out.push(e);
    }
    expect(out).toEqual([
      { token: 'Hel' + 'lo' },
      { token: ' there' },
      { done: { reply: 'Hello there' } },
    ]);
  });

  it('is a 503 before streaming when shop-ai is down', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    const gen = new AiServiceClient(configured).stream('/assistant/chat', {});
    await expect(gen.next()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
