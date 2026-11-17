export type LoggedToolCall = {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
};

export type AssistantLogEntry = {
  companyId: string;
  storeId: string;
  userId: string;
  /** The chat this turn belongs to; null if the chat couldn't be saved. */
  sessionId?: string | null;
  userMessage: string;
  assistantReply: string;
  toolCalls: LoggedToolCall[] | null;
  model: string;
  latencyMs: number;
};

export type GoodExample = { userMessage: string; assistantReply: string };
