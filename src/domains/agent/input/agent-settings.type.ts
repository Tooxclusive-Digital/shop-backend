export const AGENT_PERSONAS = ['woman', 'man', 'assistant'] as const;
export type AgentPersona = (typeof AGENT_PERSONAS)[number];

export const AGENT_TONES = ['warm', 'formal'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export type AgentSettings = {
  name: string;
  persona: AgentPersona;
  avatarUrl: string | null;
  tone: AgentTone;
  /** How it talks, in the merchant's words. Empty is none. */
  voice: string;
  /** The merchant's own greeting. Null lets the agent write it. */
  greeting: string | null;
  /** "the team", "my boss", "the owner" or a name. */
  ownerReference: string;
  knowledge: string;
  dailyCreditLimit: number | null;
  updatedAt: Date;
};

export type SaveAgentSettingsInput = {
  name: string;
  persona: AgentPersona;
  avatarUrl?: string | null;
  tone?: AgentTone;
  voice?: string;
  greeting?: string | null;
  ownerReference?: string;
  knowledge?: string;
  dailyCreditLimit?: number | null;
};
