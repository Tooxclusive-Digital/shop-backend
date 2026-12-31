import { EmailBlock, Maybe, PLATFORM_BRAND, esc, renderEmail } from '../layout';

export interface HealthReportItem {
  company: string | null;
  label: string;
  amountMinor: number | null;
  currency: string | null;
}

export interface HealthReportProblem {
  title: string;
  means: string;
  /** How many are new, which can run past those listed. */
  count: number;
  items: HealthReportItem[];
}

export interface HealthReportTemplateData {
  /** Only what is new since the last email. */
  problems: HealthReportProblem[];
}

const HEALTH_URL = 'https://support.salescenta.com/admin/health';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const money = (minor: number, currency: string | null) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: currency || 'NGN',
    currencyDisplay: 'narrowSymbol',
  }).format(minor / 100);

export function healthReportSubject(d: HealthReportTemplateData) {
  return d.problems.length === 1
    ? `SalesCenta health: ${d.problems[0].title}`
    : `SalesCenta health: ${d.problems.length} new problems`;
}

function itemLine(i: HealthReportItem) {
  return esc(
    [
      i.company,
      i.label,
      i.amountMinor === null ? null : money(i.amountMinor, i.currency),
    ]
      .filter(Boolean)
      .join(', '),
  );
}

function problemBlocks(p: HealthReportProblem): Maybe<EmailBlock>[] {
  const lines = p.items.map(itemLine);
  const more = p.count - p.items.length;
  if (p.items.length && more > 0) lines.push(`and ${more} more`);
  return [
    { type: 'heading', text: p.title },
    { type: 'text', html: esc(p.means) },
    lines.length > 0 && { type: 'list', items: lines },
  ];
}

/**
 * What SalesCenta's own checks found this morning that they hadn't before,
 * to the support app's owners. No email on a day with nothing new.
 */
export const healthReportHtml = (d: HealthReportTemplateData): string =>
  renderEmail({
    brand: PLATFORM_BRAND,
    title: healthReportSubject(d),
    preheader: d.problems.map((p) => p.title).join('. '),
    headline: `${plural(d.problems.length, 'new problem')} to look at`,
    intro: 'SalesCenta checked itself this morning and found this.',
    blocks: [
      ...d.problems.flatMap(problemBlocks),
      { type: 'button', label: 'Open Health', href: HEALTH_URL },
    ],
    footerNote:
      'Sent to owners in the support app, only when something new is found. You won’t be emailed about the same one again.',
  });
