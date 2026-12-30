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
 * date), except the greeting, which only loses the name.
 */
export function fillMessage(template: string, blanks: MessageBlanks): string {
  const value = (name: string) =>
    blanks[name.toLowerCase() as keyof MessageBlanks]?.trim() || null;
  const greeted = value('first name')
    ? template
    : template.replace(/\s*\[first name\]/gi, '');
  return greeted
    .split('\n')
    .map((line) =>
      (line.match(/[^.!?]+[.!?]*\s*|[.!?]+\s*/g) ?? [])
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
  Exclude<MessageKind, 'quote' | 'stock'>,
  Record<'whatsapp' | 'email', string>
> = {
  reply: {
    whatsapp: `${HELLO} Thank you for asking about [items]. What would you like to know, and where should we deliver?`,
    email:
      'Hello [first name], thank you for asking about [items]. We’re working on your price and will send it to you shortly. Reply to this email if there’s anything we should know.',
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
