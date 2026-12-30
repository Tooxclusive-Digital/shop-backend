import { DEFAULT_QUOTE_MESSAGE } from './automation-rules';

/**
 * The words an automation sends or offers when AI hasn't written them,
 * and every word of an email that goes out by itself: those are always
 * the store's own template with the blanks filled, so nothing AI wrote
 * reaches a customer unread.
 */
export type MessageKind =
  | 'reply'
  | 'quote'
  | 'invoice'
  | 'thanks'
  | 'check'
  | 'stock';

export type MessageBlanks = {
  'first name'?: string | null;
  items?: string | null;
  date?: string | null;
  store?: string | null;
  sender?: string | null;
  amount?: string | null;
  number?: string | null;
};

const BLANK = /\[([a-z ]+)\]/gi;

/**
 * Fills the blanks. A sentence whose blank has nothing to go in it is
 * left out ("The price holds until [date]." for a quote with no end
 * date), except the greeting, which only loses the name, and the items,
 * which only lose "for [items]".
 */
export function fillMessage(template: string, blanks: MessageBlanks): string {
  const value = (name: string) =>
    blanks[name.toLowerCase() as keyof MessageBlanks]?.trim() || null;
  let words = template;
  if (!value('first name')) {
    words = words.replace(/\s*\[first name\]/gi, '');
  }
  if (!value('items')) {
    words = words.replace(/(\s+(about|for|of))?\s*\[items\]/gi, '');
  }
  return words
    .split('\n')
    .map((line) =>
      ((line.match(/[^.!?]+[.!?]*\s*|[.!?]+\s*/g) ?? []) as string[])
        .filter((sentence) =>
          [...sentence.matchAll(BLANK)].every((m) => value(m[1])),
        )
        .join('')
        .replace(BLANK, (_, name: string) => value(name) ?? '')
        .trim(),
    )
    .join('\n')
    .trim();
}

const HELLO = 'Hi [first name], it’s [sender] from [store].';

export const TEMPLATES: Record<
  Exclude<MessageKind, 'stock'>,
  Record<'whatsapp' | 'email', string>
> = {
  quote: {
    whatsapp: `${HELLO} Did you get a chance to look at the quote for [items]? The price holds until [date]. Happy to change anything.`,
    email: DEFAULT_QUOTE_MESSAGE,
  },
  reply: {
    whatsapp: `${HELLO} Thank you for your enquiry about [items]. What would you like to know, and where should we deliver?`,
    email:
      'Hello [first name], thank you for your enquiry about [items]. We’re working on your price and will send it to you shortly. Reply to this email if there’s anything we should know.',
  },
  invoice: {
    whatsapp: `${HELLO} A quick reminder that [amount] was due on [date] for invoice [number]. If you’ve already paid, please ignore this.`,
    email:
      'Hello [first name], a quick reminder that [amount] was due on [date] for invoice [number]. If you’ve already paid, please ignore this.',
  },
  thanks: {
    whatsapp: `${HELLO} Thank you for buying [items] from us. How are you finding it? If anything isn’t right, just tell me here.`,
    email:
      'Hello [first name], thank you for buying [items] from us. How are you finding it? If anything isn’t right, reply to this email and we’ll put it right.',
  },
  check: {
    whatsapp: `${HELLO} It’s been a while since you bought [items]. Is everything still as it should be? If you need anything else, just tell me here.`,
    email:
      'Hello [first name], it’s been a while since you bought [items] from us. Is everything still as it should be? If you need anything else, reply to this email.',
  },
};

/** The subject line of each email. */
export function subjectFor(
  kind: Exclude<MessageKind, 'stock'>,
  store: string,
  number?: string | null,
): string {
  switch (kind) {
    case 'reply':
      return `Your enquiry to ${store}`;
    case 'quote':
      return `Your quote from ${store}`;
    case 'invoice':
      return number
        ? `Invoice ${number} from ${store}`
        : `Your invoice from ${store}`;
    case 'thanks':
      return `Thank you from ${store}`;
    case 'check':
      return `Is everything still as it should be?`;
  }
}

/** Why they're getting it, for the foot of the email. */
export function becauseFor(
  kind: Exclude<MessageKind, 'stock'>,
  store: string,
): string {
  switch (kind) {
    case 'reply':
      return `you asked ${store} for a price`;
    case 'quote':
      return `${store} sent you a quote`;
    case 'invoice':
      return `${store} sent you an invoice`;
    default:
      return `you bought from ${store}`;
  }
}

export function money(minor: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: minor % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** "10 January", in Lagos; with the year when it isn't this one. */
export function longDay(at: Date, now: Date = new Date()): string {
  const year = (d: Date) =>
    d.toLocaleDateString('en-GB', {
      year: 'numeric',
      timeZone: 'Africa/Lagos',
    });
  return at.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(year(at) !== year(now) ? { year: 'numeric' } : {}),
    timeZone: 'Africa/Lagos',
  });
}

/** The order to a supplier: what's running out, and how many to buy. */
export function supplierMessage(
  lines: { name: string; quantity: number }[],
): string {
  const items = lines.map((l) => `${l.quantity} × ${l.name}`);
  return items.length === 1
    ? `Hello, please can we order ${items[0]}? When could you deliver?`
    : `Hello, please can we order:\n${items.map((i) => `• ${i}`).join('\n')}\nWhen could you deliver them?`;
}

/** "the corner sofa and rug" reads oddly for "2x Sofa / Blue": keep it plain. */
export function itemsPhrase(names: string[], max = 2): string {
  const list = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  if (!list.length) return '';
  if (list.length === 1) return list[0];
  if (list.length <= max) {
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  }
  const more = list.length - max;
  return `${list.slice(0, max).join(', ')} and ${more} more`;
}

const FIRM =
  /\b(ltd|limited|plc|llc|inc|hotel|hotels|company|co|enterprises?|ventures?|homes?|suites?|lodge|properties|group|church|school|clinic|hospital|studio|cafe|café|restaurant|interiors?|designs?)\b/i;

/** The name to greet someone by; nothing for a company. */
export function firstName(
  person: { firstName?: string | null; type?: string | null },
  displayName: string | null | undefined,
): string | null {
  if (person.type === 'business') return person.firstName?.trim() || null;
  const own = person.firstName?.trim().split(/\s+/)[0];
  if (own) return own;
  const name = displayName?.trim() ?? '';
  if (!name || name.includes('@') || FIRM.test(name) || /\d/.test(name)) {
    return null;
  }
  const first = name.split(/\s+/)[0];
  // "Mr", "Mrs", "Dr" aren't names: greet without one.
  return /^(mr|mrs|ms|miss|dr|chief|alhaji|alhaja|engr|barr)\.?$/i.test(first)
    ? null
    : first;
}
