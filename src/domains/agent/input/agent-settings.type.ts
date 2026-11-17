export const AGENT_PERSONAS = ['woman', 'man', 'assistant'] as const;
export type AgentPersona = (typeof AGENT_PERSONAS)[number];

export const AGENT_TONES = ['warm', 'formal'] as const;
export type AgentTone = (typeof AGENT_TONES)[number];

export const AGENT_CHANNELS = [
  'web',
  'instagram',
  'facebook',
  'whatsapp',
] as const;
export type AgentChannel = (typeof AGENT_CHANNELS)[number];

/** How the agent sells. Each switch has a default, so new ones need no migration. */
export type AgentSelling = {
  /** Fill a cart and send a link to pay on the website. */
  checkoutLinks: boolean;
  /** Send a payment link in the chat (the payment makes the order). */
  payInChat: boolean;
  /** A "Help me choose" button on product pages. */
  helpMeChoose: boolean;
  /** Ask a guest for a phone number or email before a link or a handover. */
  askContact: boolean;
  /** Customers may negotiate, down to the floor. */
  negotiate: boolean;
  /** The most off the price, in percent, when negotiating. */
  negotiateFloorPercent: number;
};

export const AGENT_SELLING_DEFAULTS: AgentSelling = {
  checkoutLinks: true,
  payInChat: true,
  helpMeChoose: true,
  askContact: true,
  negotiate: false,
  negotiateFloorPercent: 5,
};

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
  channels: AgentChannel[];
  /** The "[name] is answering" switch, off: it replies nowhere. */
  paused: boolean;
  selling: AgentSelling;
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
  channels?: AgentChannel[];
  paused?: boolean;
  selling?: Partial<AgentSelling>;
  knowledge?: string;
  dailyCreditLimit?: number | null;
};

/** The longest "What [name] should know" can be, in characters. */
export const AGENT_KNOWLEDGE_MAX = 8000;
