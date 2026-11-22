/**
 * The nightly AI Assistant review's rules (workspace/docs/assistant-actions/
 * training.md, layer 3). Plain rules over what the database already records,
 * no AI (Tyler: "nightly review shouldn't go through AI at all"). They flag
 * turns worth a person's look; a person decides what was a mistake, and the
 * confirmed ones become eval scenarios.
 */

export type ReviewToolCall = {
  name: string;
  args?: unknown;
  result?: unknown;
};

export type ReviewCard = {
  kind: string;
  title: string;
  /** As stored, except a pending card past its expiry reads 'expired'. */
  status: string;
  error: string | null;
};

export type ReviewTurn = {
  logId: string;
  createdAt: Date;
  storeName: string;
  personName: string;
  question: string;
  reply: string;
  toolCalls: ReviewToolCall[];
  rating: string | null;
  cards: ReviewCard[];
  /** The merchant's next message in the same chat, if within minutes. */
  next: string | null;
};

export type FlagKind =
  | 'card_cancelled'
  | 'card_expired'
  | 'card_failed'
  | 'card_undone'
  | 'guard_record'
  | 'guard_figure'
  | 'tool_error'
  | 'rated_bad'
  | 'said_cant'
  | 'corrected';

export type Flag = { kind: FlagKind; text: string };

/** How soon a next message counts as a reply to this turn. */
export const NEXT_WITHIN_MS = 10 * 60_000;

// The shop-ai guards' refusals (assistant.service.ts), word for word.
const GUARD_RECORD = /wasn't named by the merchant or found by a tool/i;
const GUARD_FIGURE = /^Nobody gave /i;
const SAID_CANT = /can(?:'|’|no)t do that from here/i;
// The merchant's next message putting the reply right.
const CORRECTION =
  /^\s*(no\b|nope\b|wrong\b|not (that|this|what)\b|that'?s not\b|that is not\b|i said\b|i meant\b|you (got|did) (it|that) wrong|incorrect\b)/i;

const errorOf = (result: unknown) =>
  result && typeof result === 'object' && 'error' in result
    ? String((result as { error: unknown }).error ?? '')
    : '';
const proposed = (result: unknown) =>
  !!result &&
  typeof result === 'object' &&
  (result as { proposed?: unknown }).proposed === true;

const cut = (s: string, n = 160) =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;

/** Why a turn is worth a look; none means it isn't. */
export function flagsFor(t: ReviewTurn): Flag[] {
  const flags: Flag[] = [];

  for (const c of t.cards) {
    if (c.status === 'cancelled') {
      flags.push({ kind: 'card_cancelled', text: `Cancelled: ${c.title}` });
    } else if (c.status === 'expired') {
      flags.push({ kind: 'card_expired', text: `Left to expire: ${c.title}` });
    } else if (c.status === 'failed') {
      flags.push({
        kind: 'card_failed',
        text: `Failed on Confirm: ${c.title}${c.error ? ` (${cut(c.error)})` : ''}`,
      });
    } else if (c.status === 'undone') {
      flags.push({ kind: 'card_undone', text: `Undone: ${c.title}` });
    }
  }

  const changeCalls = t.toolCalls.filter((c) => c.name.startsWith('propose_'));
  const madeACard = changeCalls.some((c) => proposed(c.result));
  for (const c of changeCalls) {
    const error = errorOf(c.result);
    if (!error) continue;
    if (GUARD_RECORD.test(error)) {
      flags.push({
        kind: 'guard_record',
        text: `Named a record nobody mentioned (${c.name})`,
      });
    } else if (GUARD_FIGURE.test(error)) {
      flags.push({
        kind: 'guard_figure',
        text: `Used a figure nobody gave (${c.name})`,
      });
    } else if (!madeACard) {
      flags.push({
        kind: 'tool_error',
        text: `${c.name} made no card: ${cut(error)}`,
      });
    }
  }

  if (t.rating === 'bad') {
    flags.push({ kind: 'rated_bad', text: 'Rated bad' });
  }
  if (SAID_CANT.test(t.reply)) {
    flags.push({ kind: 'said_cant', text: 'Said it can’t do it from here' });
  }
  if (t.next && CORRECTION.test(t.next)) {
    flags.push({
      kind: 'corrected',
      text: `Corrected next: “${cut(t.next, 120)}”`,
    });
  }

  // One line per kind of problem with the same text is enough, the most
  // serious first.
  return flags
    .filter(
      (f, i) =>
        flags.findIndex((g) => g.kind === f.kind && g.text === f.text) === i,
    )
    .sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind));
}

// Most worth a look first: a guard catching a made-up record or figure, a
// card that failed or was put back, the merchant correcting it, then the
// rest. A card left to expire is often just someone looking.
const SEVERITY: FlagKind[] = [
  'guard_record',
  'guard_figure',
  'card_failed',
  'card_undone',
  'corrected',
  'rated_bad',
  'tool_error',
  'said_cant',
  'card_cancelled',
  'card_expired',
];

/** Flagged turns, the most serious first, then the earliest. */
export function bySeverity<T extends { flags: Flag[]; createdAt: Date }>(
  turns: T[],
): T[] {
  const rank = (t: T) =>
    Math.min(...t.flags.map((f) => SEVERITY.indexOf(f.kind)));
  return [...turns].sort(
    (a, b) =>
      rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

export type CardCounts = {
  kind: string;
  made: number;
  confirmed: number;
  cancelled: number;
  expired: number;
  failed: number;
  undone: number;
};

/** Each kind of card made in the window, and what became of them. */
export function countCards(
  cards: { kind: string; status: string }[],
): CardCounts[] {
  const by = new Map<string, CardCounts>();
  for (const c of cards) {
    const row = by.get(c.kind) ?? {
      kind: c.kind,
      made: 0,
      confirmed: 0,
      cancelled: 0,
      expired: 0,
      failed: 0,
      undone: 0,
    };
    row.made++;
    // An undone card was confirmed first.
    if (c.status === 'confirmed' || c.status === 'undone') row.confirmed++;
    if (c.status === 'cancelled') row.cancelled++;
    if (c.status === 'expired') row.expired++;
    if (c.status === 'failed') row.failed++;
    if (c.status === 'undone') row.undone++;
    by.set(c.kind, row);
  }
  return [...by.values()].sort((a, b) => b.made - a.made);
}

/** A reply as plain text: links as their words, no bold or headings. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** What the Assistant tried, as one line per call: "propose_edit_order → card". */
export function triedLines(calls: ReviewToolCall[]): string[] {
  return calls.map((c) => {
    if (proposed(c.result)) {
      const title = (c.result as { title?: unknown }).title;
      return `${c.name} → card${title ? ` “${String(title)}”` : ''}`;
    }
    const error = errorOf(c.result);
    return error ? `${c.name} → ${cut(error, 140)}` : c.name;
  });
}
