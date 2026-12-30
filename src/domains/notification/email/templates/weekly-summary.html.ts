import {
  EmailBlock,
  PLATFORM_BRAND,
  esc,
  renderEmail,
  strong,
} from '../layout';

export interface WeeklySummaryTemplateData {
  storeName: string;
  firstName?: string | null;
  won: { count: number; value: string };
  /** Live deals nothing has happened on for a while. */
  quiet: number;
  /** What's waiting for each person, most first. */
  waiting: { name: string; count: number }[];
  automationsUrl: string;
}

const many = (n: number, one: string, more: string) =>
  `${n} ${n === 1 ? one : more}`;

export const weeklySummarySubject = (d: { storeName: string }) =>
  `The week at ${d.storeName}`;

/**
 * To owners and managers, once a week, where the store has turned it on:
 * what was won, what went quiet, and what's waiting for whom.
 */
export const weeklySummaryHtml = (d: WeeklySummaryTemplateData): string => {
  const name = d.firstName?.trim();
  const blocks: (EmailBlock | false)[] = [
    {
      type: 'facts',
      rows: [
        {
          label: 'Won',
          value: d.won.count
            ? `${many(d.won.count, 'deal', 'deals')}, ${esc(d.won.value)}`
            : 'Nothing this week',
        },
        {
          label: 'Went quiet',
          value: d.quiet ? many(d.quiet, 'deal', 'deals') : 'None',
        },
      ],
    },
    d.waiting.length > 0 && { type: 'heading', text: 'Waiting for someone' },
    d.waiting.length > 0 && {
      type: 'list',
      items: d.waiting.map((w) => `${strong(w.name)}: ${w.count}`),
    },
    { type: 'button', label: 'Open Automations', href: d.automationsUrl },
  ];
  return renderEmail({
    brand: PLATFORM_BRAND,
    title: weeklySummarySubject(d),
    preheader: d.won.count
      ? `${many(d.won.count, 'deal', 'deals')} won, worth ${d.won.value}.`
      : `What’s waiting at ${d.storeName}.`,
    headline: `The week at ${esc(d.storeName)}`,
    intro: `${name ? `Hi ${esc(name)}, here’s` : 'Here’s'} how sales went over the last 7 days.`,
    blocks,
    footerNote:
      'You’re getting this because the weekly summary is on in Automations.',
  });
};
