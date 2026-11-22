import {
  EmailBlock,
  ItemLine,
  Maybe,
  PLATFORM_BRAND,
  esc,
  renderEmail,
} from '../layout';

export interface AssistantReviewTurn {
  /** Already formatted, e.g. "Sat 21 Nov, 14:05". */
  at: string;
  storeName: string;
  personName: string;
  question: string;
  reply: string;
  /** Why the rules flagged it. */
  flags: string[];
  /** What the Assistant tried, one line per call. */
  tried: string[];
  logId: string;
}

export interface AssistantReviewCardRow {
  /** The kind as people say it, e.g. "Order changes". */
  label: string;
  made: number;
  confirmed: number;
  cancelled: number;
  expired: number;
  failed: number;
  undone: number;
}

export interface AssistantReviewTemplateData {
  /** The day covered, e.g. "Saturday 21 November". */
  day: string;
  /** Every turn that day. */
  turns: number;
  /** Every turn flagged, which can run past those listed. */
  flaggedCount: number;
  flagged: AssistantReviewTurn[];
  cards: AssistantReviewCardRow[];
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const cut = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;

export function assistantReviewSubject(d: AssistantReviewTemplateData) {
  return d.flaggedCount
    ? `AI Assistant: ${plural(d.flaggedCount, 'conversation')} to look at`
    : 'AI Assistant: nothing flagged';
}

function cardLine(c: AssistantReviewCardRow): ItemLine {
  const parts = [
    `${c.confirmed} confirmed`,
    c.undone && `${c.undone} undone`,
    c.cancelled && `${c.cancelled} cancelled`,
    c.expired && `${c.expired} expired`,
    c.failed && `${c.failed} failed`,
  ].filter(Boolean);
  return {
    name: esc(c.label),
    detail: esc(parts.join(' · ')),
    amount: plural(c.made, 'card'),
  };
}

// Long text reads left-aligned, so a conversation is text blocks, not facts.
function turnBlocks(t: AssistantReviewTurn): Maybe<EmailBlock>[] {
  return [
    { type: 'heading', text: `${t.storeName} · ${t.personName} · ${t.at}` },
    {
      type: 'text',
      html: `<strong>Flagged:</strong> ${esc(t.flags.join('; '))}`,
    },
    { type: 'quote', html: esc(cut(t.question, 400)) },
    {
      type: 'text',
      html: `<strong>Replied:</strong> ${esc(cut(t.reply, 600))}`,
    },
    t.tried.length > 0 && {
      type: 'list',
      items: t.tried.map((l) => esc(l)),
    },
    { type: 'note', html: `Log ${esc(t.logId)}` },
  ];
}

/**
 * The morning review of yesterday's AI Assistant conversations, to the
 * SalesCenta team. Flagged by rules, not AI (assistant-review.rules.ts):
 * a person decides what was a mistake.
 */
export const assistantReviewHtml = (d: AssistantReviewTemplateData): string => {
  const more = d.flaggedCount - d.flagged.length;
  const headline = d.flaggedCount
    ? `${plural(d.flaggedCount, 'conversation')} to look at`
    : 'Nothing flagged';
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: assistantReviewSubject(d),
    preheader: d.flagged.length
      ? `${d.flagged[0].storeName}: ${d.flagged[0].flags[0]}. ${plural(d.turns, 'conversation')} on ${d.day}.`
      : `${plural(d.turns, 'conversation')} with the AI Assistant on ${d.day}, none flagged.`,
    eyebrow: `AI Assistant review · ${d.day}`,
    headline,
    blocks: [
      {
        type: 'text',
        html: `${esc(plural(d.turns, 'conversation'))} with the AI Assistant across all stores. Flagged by rules, not AI: a cancelled, undone or failed card, a guard stopping a card, a bad rating, "I can't do that from here", or the merchant correcting it next.`,
      },
      d.cards.length > 0 && { type: 'heading', text: 'Change cards' },
      d.cards.length > 0 && { type: 'items', lines: d.cards.map(cardLine) },
      ...d.flagged.flatMap(turnBlocks),
      more > 0 && {
        type: 'note',
        html: `And ${esc(plural(more, 'more flagged conversation'))}, in assistant_logs.`,
      },
    ],
    footerNote:
      'Sent to the SalesCenta team each morning the AI Assistant was used. Confirmed mistakes become eval scenarios (workspace/docs/assistant-actions/training.md).',
  });
};
