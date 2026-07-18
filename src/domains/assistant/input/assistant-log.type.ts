export type LoggedToolCall = {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
};

export type AssistantLogEntry = {
  companyId: string;
  storeId: string;
  userId: string;
  userMessage: string;
  assistantReply: string;
  toolCalls: LoggedToolCall[] | null;
  model: string;
  latencyMs: number;
};

export type GoodExample = { userMessage: string; assistantReply: string };
