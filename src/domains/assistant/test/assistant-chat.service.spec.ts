/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AssistantChatService } from 'src/domains/assistant/services/assistant-chat.service';
import { AssistantToolsService } from 'src/domains/assistant/services/assistant-tools.service';
import { AssistantHistoryService } from 'src/domains/assistant/services/assistant-history.service';
import { AssistantLogService } from 'src/domains/assistant/services/assistant-log.service';

const COMPANY_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';
const USER_ID = 'c3d4e5f6-0000-4000-8000-000000000003';
const OTHER_COMPANY_ID = 'ffffffff-0000-4000-8000-000000000009';
const OTHER_STORE_ID = 'eeeeeeee-0000-4000-8000-000000000008';

// Everything a tool can ask for, so these tests exercise an unrestricted user.
const EVERY_PERMISSION = [
  'analytics.read',
  'orders.read',
  'billing.payments.read',
  'billing.invoices.read',
  'subscription.read',
  'products.read',
  'inventory.read',
  'inventory.transfers.read',
  'loyalty.read',
  'campaigns.read',
  'discounts.read',
  'shipping.zones.read',
  'billing.taxes.read',
  'customers.read',
];

const mockCreate = jest.fn();

jest.mock('openai', () => {
  const MockOpenAI = jest.fn().mockImplementation(() => ({
    chat: { completions: { create: mockCreate } },
  }));
  return { __esModule: true, default: MockOpenAI };
});

const mockConfig = {
  get: jest.fn((key: string) =>
    key === 'OPENAI_API_KEY' ? 'test-key' : undefined,
  ),
};

const mockTools = {
  runTool: jest.fn(),
};

const mockHistory = {
  get: jest.fn(),
  append: jest.fn(),
};

const mockLog = {
  log: jest.fn(),
  getGoodExamples: jest.fn(),
};

describe('AssistantChatService', () => {
  let service: AssistantChatService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCreate.mockReset();
    mockConfig.get.mockImplementation((key: string) =>
      key === 'OPENAI_API_KEY' ? 'test-key' : undefined,
    );
    mockHistory.get.mockResolvedValue([]);
    mockHistory.append.mockResolvedValue([]);
    mockLog.log.mockResolvedValue(undefined);
    mockLog.getGoodExamples.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssistantChatService,
        { provide: ConfigService, useValue: mockConfig },
        { provide: AssistantToolsService, useValue: mockTools },
        { provide: AssistantHistoryService, useValue: mockHistory },
        { provide: AssistantLogService, useValue: mockLog },
      ],
    }).compile();

    service = module.get<AssistantChatService>(AssistantChatService);
  });

  it('returns the assistant message directly when no tool call is made', async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: 'Hello there', tool_calls: undefined } }],
    });

    const result = await service.chat(
      COMPANY_ID,
      STORE_ID,
      USER_ID,
      EVERY_PERMISSION,
      'hi',
    );

    expect(result).toEqual({ message: 'Hello there' });
    expect(mockTools.runTool).not.toHaveBeenCalled();
  });

  it('executes tool calls then returns the follow-up completion', async () => {
    mockCreate
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'get_sales_summary',
                    arguments: JSON.stringify({ range: '7d' }),
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'You made 12 sales this week.' } }],
      });

    mockTools.runTool.mockResolvedValue({ totalOrders: 12 });

    const result = await service.chat(
      COMPANY_ID,
      STORE_ID,
      USER_ID,
      EVERY_PERMISSION,
      'how many orders this week',
    );

    expect(result).toEqual({ message: 'You made 12 sales this week.' });
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('always passes the authenticated companyId/storeId to tools, never a model-supplied one', async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'get_low_stock_items',
                  // A malicious/hallucinated arg trying to read another company's data.
                  arguments: JSON.stringify({
                    companyId: OTHER_COMPANY_ID,
                    storeId: OTHER_STORE_ID,
                  }),
                },
              },
            ],
          },
        },
      ],
    });
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: 'done' } }],
    });

    mockTools.runTool.mockResolvedValue([]);

    await service.chat(
      COMPANY_ID,
      STORE_ID,
      USER_ID,
      EVERY_PERMISSION,
      'low stock please',
    );

    expect(mockTools.runTool).toHaveBeenCalledWith(
      'get_low_stock_items',
      expect.objectContaining({
        companyId: OTHER_COMPANY_ID,
        storeId: OTHER_STORE_ID,
      }),
      { companyId: COMPANY_ID, storeId: STORE_ID, channel: 'web' },
    );
  });

  it('handles malformed tool call arguments without throwing', async () => {
    mockCreate
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'get_low_stock_items',
                    arguments: '{not valid json',
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: 'ok' } }],
      });

    mockTools.runTool.mockResolvedValue([]);

    await expect(
      service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'low stock',
      ),
    ).resolves.toEqual({ message: 'ok' });
  });

  describe('what a role can read', () => {
    const SALES = ['orders.read', 'products.read'];
    const offeredTools = () =>
      mockCreate.mock.calls[0][0].tools.map((t: any) => t.function.name);
    const systemText = () =>
      mockCreate.mock.calls[0][0].messages
        .filter((m: any) => m.role === 'system')
        .map((m: any) => m.content)
        .join(' ');

    it('only offers the model tools this person can use', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'hi' } }],
      });

      await service.chat(COMPANY_ID, STORE_ID, USER_ID, SALES, 'gross sales?');

      expect(offeredTools()).toContain('get_recent_orders');
      expect(offeredTools()).toContain('get_how_to_guide');
      expect(offeredTools()).not.toContain('get_sales_summary');
    });

    it('refuses a tool the model names anyway', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'get_sales_summary', arguments: '{}' },
                },
              ],
            },
          },
        ],
      });
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'not in your role' } }],
      });

      await service.chat(COMPANY_ID, STORE_ID, USER_ID, SALES, 'gross sales?');

      expect(mockTools.runTool).not.toHaveBeenCalled();
    });

    it('tells Zuri about the limit, and gives no real past replies', async () => {
      mockLog.getGoodExamples.mockResolvedValue([
        { userMessage: 'sales?', assistantReply: 'Gross sales were N94M' },
      ]);
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'hi' } }],
      });

      await service.chat(COMPANY_ID, STORE_ID, USER_ID, SALES, 'hello');

      expect(systemText()).toContain("role doesn't include");
      expect(mockLog.getGoodExamples).not.toHaveBeenCalled();
      expect(
        JSON.stringify(mockCreate.mock.calls[0][0].messages),
      ).not.toContain('N94M');
    });

    it('adds no limit message for someone with every tool', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'hi' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'hello',
      );

      expect(systemText()).not.toContain("role doesn't include");
    });
  });

  describe('good examples (few-shot)', () => {
    it('does not add any extra messages when there are no good examples', async () => {
      mockLog.getGoodExamples.mockResolvedValue([]);
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'an answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a question',
      );

      const sentMessages = mockCreate.mock.calls[0][0].messages;
      // Only the system prompt + the user's own question — no few-shot
      // preamble and no stray example turns.
      expect(sentMessages).toHaveLength(2);
    });

    it('injects good examples as user/assistant turns after the system prompt', async () => {
      mockLog.getGoodExamples.mockResolvedValue([
        {
          userMessage: 'how many orders this week',
          assistantReply: 'You had 12 orders.',
        },
      ]);
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'an answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a new question',
      );

      const sentMessages = mockCreate.mock.calls[0][0].messages;
      expect(sentMessages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: 'how many orders this week',
          }),
          expect.objectContaining({
            role: 'assistant',
            content: 'You had 12 orders.',
          }),
        ]),
      );
      // The example turns must come before the real user question, and the
      // real question must still be last.
      const lastMessage = sentMessages[sentMessages.length - 1];
      expect(lastMessage).toEqual(
        expect.objectContaining({ role: 'user', content: 'a new question' }),
      );
    });

    it('is scoped by companyId only, matching AssistantLogService.getGoodExamples', async () => {
      mockLog.getGoodExamples.mockResolvedValue([]);
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'an answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a question',
      );

      expect(mockLog.getGoodExamples).toHaveBeenCalledWith(COMPANY_ID);
    });
  });

  describe('conversation history', () => {
    it('loads prior history and includes it in the prompt sent to OpenAI', async () => {
      mockHistory.get.mockResolvedValue([
        { role: 'user', content: 'earlier question' },
        { role: 'assistant', content: 'earlier answer' },
      ]);
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'follow-up answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'follow-up question',
      );

      const sentMessages = mockCreate.mock.calls[0][0].messages;
      expect(sentMessages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: 'earlier question',
          }),
          expect.objectContaining({
            role: 'assistant',
            content: 'earlier answer',
          }),
          expect.objectContaining({
            role: 'user',
            content: 'follow-up question',
          }),
        ]),
      );
      expect(mockHistory.get).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
      );
    });

    it('appends the new user message and assistant reply to history after a plain reply', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'the answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a question',
      );

      expect(mockHistory.append).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        [
          { role: 'user', content: 'a question' },
          { role: 'assistant', content: 'the answer' },
        ],
      );
    });

    it('appends history after a tool-calling round trip too', async () => {
      mockCreate
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_sales_summary',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'tool-backed answer' } }],
        });
      mockTools.runTool.mockResolvedValue({ totalOrders: 3 });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'orders this week',
      );

      expect(mockHistory.append).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        [
          { role: 'user', content: 'orders this week' },
          { role: 'assistant', content: 'tool-backed answer' },
        ],
      );
    });

    it('getHistory delegates to AssistantHistoryService.get', async () => {
      mockHistory.get.mockResolvedValue([
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ]);

      const result = await service.getHistory(COMPANY_ID, STORE_ID, USER_ID);

      expect(result).toEqual([
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ]);
      expect(mockHistory.get).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
      );
    });
  });

  describe('durable logging', () => {
    it('logs a plain reply with toolCalls null and a model name', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'the answer' } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a question',
      );

      expect(mockLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: COMPANY_ID,
          storeId: STORE_ID,
          userId: USER_ID,
          userMessage: 'a question',
          assistantReply: 'the answer',
          toolCalls: null,
          model: expect.any(String),
          latencyMs: expect.any(Number),
        }),
      );
    });

    it('logs the tool name/args/result for a tool-calling round trip', async () => {
      mockCreate
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_sales_summary',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'tool-backed answer' } }],
        });
      mockTools.runTool.mockResolvedValue({ totalOrders: 3 });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'orders this week',
      );

      expect(mockLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          toolCalls: [
            {
              name: 'get_sales_summary',
              args: { range: '7d' },
              result: { totalOrders: 3 },
            },
          ],
        }),
      );
    });

    it('measures a non-negative latency', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'ok' } }],
      });

      await service.chat(COMPANY_ID, STORE_ID, USER_ID, EVERY_PERMISSION, 'hi');

      const loggedArgs = mockLog.log.mock.calls[0][0];
      expect(loggedArgs.latencyMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('chatStream', () => {
    function fakeStream(chunks: Array<string | undefined>) {
      return {
        [Symbol.asyncIterator]: async function* () {
          for (const content of chunks) {
            yield { choices: [{ delta: { content } }] };
          }
        },
      };
    }

    it('yields tokens that concatenate to the full reply, after a tool call', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'get_sales_summary',
                    arguments: JSON.stringify({ range: '7d' }),
                  },
                },
              ],
            },
          },
        ],
      });
      mockTools.runTool.mockResolvedValue({ totalOrders: 12 });
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'answer', tool_calls: undefined } }],
      });
      mockCreate.mockResolvedValueOnce(
        fakeStream(['Hello', ' ', 'there', undefined]),
      );

      const tokens: string[] = [];
      for await (const token of service.chatStream(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'hi',
      )) {
        if (token.token !== undefined) tokens.push(token.token);
      }

      expect(tokens.join('')).toBe('Hello there');
    });

    it('yields the early reply whole when no tool call and no final stream is needed', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          { message: { content: 'Quick answer', tool_calls: undefined } },
        ],
      });

      const tokens: string[] = [];
      for await (const token of service.chatStream(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'where can I find invoices',
      )) {
        if (token.token !== undefined) tokens.push(token.token);
      }

      expect(tokens).toEqual(['Quick answer']);
      expect(mockCreate).toHaveBeenCalledTimes(1);
    });

    it('runs tool calls before streaming the final answer', async () => {
      mockCreate
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_sales_summary',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'answer', tool_calls: undefined } }],
        })
        .mockResolvedValueOnce(fakeStream(['You made 12 sales.', undefined]));
      mockTools.runTool.mockResolvedValue({ totalOrders: 12 });

      const tokens: string[] = [];
      for await (const token of service.chatStream(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'orders this week',
      )) {
        if (token.token !== undefined) tokens.push(token.token);
      }

      expect(tokens.join('')).toBe('You made 12 sales.');
      expect(mockTools.runTool).toHaveBeenCalledWith(
        'get_sales_summary',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID, channel: 'web' },
      );
    });

    it('appends history and writes the durable log with the accumulated reply after the stream completes', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'get_sales_summary',
                    arguments: JSON.stringify({ range: '7d' }),
                  },
                },
              ],
            },
          },
        ],
      });
      mockTools.runTool.mockResolvedValue({ totalOrders: 12 });
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'answer', tool_calls: undefined } }],
      });
      mockCreate.mockResolvedValueOnce(
        fakeStream(['Full', ' reply', undefined]),
      );

      const tokens: string[] = [];
      for await (const token of service.chatStream(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'a question',
      )) {
        if (token.token !== undefined) tokens.push(token.token);
      }

      expect(mockHistory.append).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        [
          { role: 'user', content: 'a question' },
          { role: 'assistant', content: 'Full reply' },
        ],
      );
      expect(mockLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: COMPANY_ID,
          storeId: STORE_ID,
          userId: USER_ID,
          userMessage: 'a question',
          assistantReply: 'Full reply',
          toolCalls: [
            {
              name: 'get_sales_summary',
              args: { range: '7d' },
              result: { totalOrders: 12 },
            },
          ],
          latencyMs: expect.any(Number),
        }),
      );
    });

    it('logs toolCalls for a streamed reply that required a tool', async () => {
      mockCreate
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_sales_summary',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'answer', tool_calls: undefined } }],
        })
        .mockResolvedValueOnce(fakeStream(['tool-backed answer', undefined]));
      mockTools.runTool.mockResolvedValue({ totalOrders: 3 });

      const tokens: string[] = [];
      for await (const token of service.chatStream(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'orders this week',
      )) {
        if (token.token !== undefined) tokens.push(token.token);
      }

      expect(mockLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          toolCalls: [
            {
              name: 'get_sales_summary',
              args: { range: '7d' },
              result: { totalOrders: 3 },
            },
          ],
        }),
      );
    });
  });

  describe('multi-round tool calling', () => {
    it('lets the model call more tools after seeing the first results', async () => {
      mockCreate
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'get_sales_summary',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_2',
                    type: 'function',
                    function: {
                      name: 'get_orders_by_channel',
                      arguments: JSON.stringify({ range: '7d' }),
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          choices: [
            {
              message: {
                content: 'Sales fell 18%, likely the paid channel.',
                tool_calls: undefined,
              },
            },
          ],
        });
      mockTools.runTool.mockResolvedValue({ total: 1 });

      const result = await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'why did sales drop',
      );

      expect(result.message).toBe('Sales fell 18%, likely the paid channel.');
      expect(mockTools.runTool).toHaveBeenCalledTimes(2);
      expect(mockTools.runTool.mock.calls.map((c) => c[0])).toEqual([
        'get_sales_summary',
        'get_orders_by_channel',
      ]);
    });

    it('stops offering tools on the final round so a reply is always produced', async () => {
      const wantsTool = {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_x',
                  type: 'function',
                  function: {
                    name: 'get_sales_summary',
                    arguments: '{}',
                  },
                },
              ],
            },
          },
        ],
      };
      // The model asks for a tool on every round it is allowed to.
      mockCreate
        .mockResolvedValueOnce(wantsTool)
        .mockResolvedValueOnce(wantsTool)
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'Capped answer.' } }],
        });
      mockTools.runTool.mockResolvedValue({ total: 1 });

      const result = await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'why did sales drop',
      );

      expect(result.message).toBe('Capped answer.');
      // Three model calls max, and the last one was made with tools disabled.
      expect(mockCreate).toHaveBeenCalledTimes(3);
      expect(mockCreate.mock.calls[2][0].tool_choice).toBe('none');
      // Only the two rounds that were allowed to request tools ran any.
      expect(mockTools.runTool).toHaveBeenCalledTimes(2);
    });
  });

  describe('page context', () => {
    it('injects the current page as a system message when the client sends one', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'ok', tool_calls: undefined } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'what is this?',
        'web',
        {
          page: 'dashboard_overview',
        },
      );

      const sent = mockCreate.mock.calls[0][0].messages;
      const injected = sent.filter(
        (m: { role: string; content?: string }) =>
          m.role === 'system' && m.content?.includes('dashboard_overview'),
      );
      expect(injected).toHaveLength(1);
    });

    it('includes the entity id when the page is showing a specific record', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'ok', tool_calls: undefined } }],
      });

      await service.chat(
        COMPANY_ID,
        STORE_ID,
        USER_ID,
        EVERY_PERMISSION,
        'why is this late?',
        'web',
        {
          page: 'order_detail',
          entityId: STORE_ID,
        },
      );

      const sent = mockCreate.mock.calls[0][0].messages;
      const injected = sent.find(
        (m: { role: string; content?: string }) =>
          m.role === 'system' && m.content?.includes('order_detail'),
      );
      expect(injected.content).toContain(STORE_ID);
    });

    it('sends no page-context message at all when the client omits it', async () => {
      mockCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'ok', tool_calls: undefined } }],
      });

      await service.chat(COMPANY_ID, STORE_ID, USER_ID, EVERY_PERMISSION, 'hi');

      const sent = mockCreate.mock.calls[0][0].messages;
      const injected = sent.filter(
        (m: { role: string; content?: string }) =>
          m.role === 'system' && m.content?.includes('currently on the'),
      );
      expect(injected).toHaveLength(0);
    });
  });
});
