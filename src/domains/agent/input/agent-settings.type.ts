export const AGENT_PERSONAS = ['woman', 'man', 'assistant'] as const;
export type AgentPersona = (typeof AGENT_PERSONAS)[number];

export const AGENT_TONES = ['warm', 'formal'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export type AgentSettings = {
  name: string;
  persona: AgentPersona;
  avatarUrl: string | null;
  tone: AgentTone;
  knowledge: string;
  dailyCreditLimit: number | null;
  updatedAt: Date;
};

export type SaveAgentSettingsInput = {
  name: string;
  persona: AgentPersona;
  avatarUrl?: string | null;
  tone?: AgentTone;
  knowledge?: string;
  dailyCreditLimit?: number | null;
};
