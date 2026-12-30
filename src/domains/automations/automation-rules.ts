/**
 * The automations a store can switch on, and what each can be set to.
 *
 * Nothing here emails a customer until someone sets it to 'auto': the
 * ones that write to customers start on 'ask', which only lists what's
 * waiting, with the message ready.
 */
export const RULE_KEYS = [
  'reply',
  'deals',
  'quote',
  'quiet',
  'weekly',
  'invoice',
  'orders',
  'after',
  'review',
  'cart',
  'stock',
] as const;
export type RuleKey = (typeof RULE_KEYS)[number];

export type RuleMode = 'auto' | 'ask' | 'off';
export type Channel = 'whatsapp' | 'email';

export type RuleConfig = Record<string, unknown>;

type Choice = { type: 'choice'; options: readonly (string | number)[] };
type People = { type: 'people' };
type Text = { type: 'text'; max: number };
export type RuleField = (Choice | People | Text) & { default: unknown };

export type RuleDefinition = {
  modes: readonly RuleMode[];
  mode: RuleMode;
  /** Needs the Sales CRM: it works on deals. */
  crm: boolean;
  /** What someone needs to see it at all. */
  permission: string;
  fields: Record<string, RuleField>;
};

const choice = <T extends string | number>(
  options: readonly T[],
  fallback: T,
): RuleField => ({ type: 'choice', options, default: fallback });

/** Hours are kept in days, so 1/24 is an hour. */
const HOUR = 'hour';
const FOUR_HOURS = '4_hours';
const DAY = 'day';

/** 0 as a second reminder's wait means there isn't one. */
export const NO_SECOND = 0;

export const DEFAULT_QUOTE_MESSAGE =
  'Hello [first name], did you get a chance to look at the quote for [items]? The price holds until [date]. Reply here if you’d like anything changed.';

export const RULES: Record<RuleKey, RuleDefinition> = {
  reply: {
    modes: ['auto', 'ask', 'off'],
    mode: 'ask',
    crm: true,
    permission: 'deals.read',
    fields: {
      wait: choice([HOUR, FOUR_HOURS, DAY], DAY),
      by: choice(['whatsapp', 'email'], 'whatsapp'),
    },
  },
  deals: {
    modes: ['auto', 'off'],
    mode: 'auto',
    crm: true,
    permission: 'deals.read',
    fields: {
      // Nobody picked: whoever Settings → Pipelines gives them to.
      people: { type: 'people', default: [] },
      tick: choice(['contact', 'never'], 'contact'),
    },
  },
  quote: {
    modes: ['auto', 'ask', 'off'],
    mode: 'ask',
    crm: true,
    permission: 'deals.read',
    fields: {
      first: choice([2, 3, 5], 3),
      old: choice([30, 60, 90], 30),
      second: choice([7, 10, 14, NO_SECOND], 7),
      noEmail: choice(['whatsapp', 'skip'], 'whatsapp'),
      message: { type: 'text', max: 600, default: DEFAULT_QUOTE_MESSAGE },
    },
  },
  quiet: {
    modes: ['auto', 'ask', 'off'],
    mode: 'ask',
    crm: true,
    permission: 'deals.read',
    fields: { wait: choice([14, 30, 60], 30) },
  },
  weekly: {
    modes: ['auto', 'off'],
    mode: 'off',
    crm: true,
    permission: 'deals.read_all',
    fields: {
      day: choice(['monday', 'friday'], 'monday'),
      to: choice(['managers', 'owners'], 'managers'),
    },
  },
  invoice: {
    modes: ['auto', 'ask', 'off'],
    mode: 'ask',
    crm: false,
    permission: 'billing.invoices.read',
    fields: { wait: choice([1, 3, 7], 3) },
  },
  orders: {
    // Always a person's call: marking an order sent takes its items out
    // of stock.
    modes: ['ask', 'off'],
    mode: 'ask',
    crm: false,
    permission: 'orders.read',
    fields: {
      wait: choice([1, 2, 3], 1),
      old: choice([30, 60, 90], 30),
    },
  },
  after: {
    modes: ['auto', 'ask', 'off'],
    mode: 'ask',
    crm: true,
    permission: 'deals.read',
    fields: {
      thanks: choice([7, 14, 21], 14),
      check: choice([30, 60, 90], 60),
    },
  },
  // These two are switches that already exist: the Reviews plugin's
  // request emails, and the Abandoned cart recovery plugin.
  review: {
    modes: ['auto', 'off'],
    mode: 'off',
    crm: false,
    permission: 'orders.read',
    fields: {},
  },
  cart: {
    modes: ['auto', 'off'],
    mode: 'off',
    crm: false,
    permission: 'orders.read',
    fields: {},
  },
  stock: {
    modes: ['ask', 'off'],
    mode: 'ask',
    crm: false,
    permission: 'inventory.read',
    fields: { wait: choice([7, 14, 30], 7) },
  },
};

export type RuleSetting = { mode: RuleMode; config: RuleConfig };

export function isRuleKey(value: unknown): value is RuleKey {
  return RULE_KEYS.includes(value as RuleKey);
}

function clean(field: RuleField, value: unknown): unknown {
  switch (field.type) {
    case 'choice':
      return field.options.includes(value as string | number)
        ? value
        : undefined;
    case 'people':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? [...new Set(value as string[])].slice(0, 20)
        : undefined;
    case 'text': {
      if (typeof value !== 'string') return undefined;
      const text = value.trim();
      return text ? text.slice(0, field.max) : undefined;
    }
  }
}

/**
 * A stored setting filled in with the rule's defaults. An option that has
 * since been taken away reads as the default, never as nothing.
 */
export function resolveSetting(
  rule: RuleKey,
  stored?: { mode?: unknown; config?: RuleConfig | null } | null,
): RuleSetting {
  const def = RULES[rule];
  const mode = def.modes.includes(stored?.mode as RuleMode)
    ? (stored!.mode as RuleMode)
    : def.mode;
  const config: RuleConfig = {};
  for (const [key, field] of Object.entries(def.fields)) {
    config[key] = clean(field, stored?.config?.[key]) ?? field.default;
  }
  return { mode, config };
}

/** What's wrong with a change someone sent, or null when it's fine. */
export function settingProblem(
  rule: RuleKey,
  patch: { mode?: unknown; config?: RuleConfig },
): string | null {
  const def = RULES[rule];
  if (
    patch.mode !== undefined &&
    !def.modes.includes(patch.mode as RuleMode)
  ) {
    return "That isn't something this automation can be set to";
  }
  for (const [key, value] of Object.entries(patch.config ?? {})) {
    const field = def.fields[key];
    if (!field) return `This automation has no "${key}" setting`;
    if (clean(field, value) === undefined) {
      return field.type === 'text'
        ? 'Write the message'
        : `Pick one of the choices for "${key}"`;
    }
  }
  return null;
}

/** A reply's wait, in hours. */
export function waitHours(value: unknown): number {
  return value === HOUR ? 1 : value === FOUR_HOURS ? 4 : 24;
}
