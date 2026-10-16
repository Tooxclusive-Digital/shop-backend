import {
  EMAIL_COLORS,
  EmailBlock,
  ItemLine,
  Maybe,
  PLATFORM_BRAND,
  esc,
  link,
  renderEmail,
  strong,
} from '../layout';

export interface FollowUpsDigestRow {
  customerName: string;
  dealTitle: string;
  /** What to do. Empty reads "Follow up". */
  note?: string | null;
  storeName: string;
  stageName: string;
  /** Overdue rows only. */
  daysOverdue?: number;
  /** On nobody yet: in a manager's summary, to hand out. */
  noOwner?: boolean;
  url?: string;
}

export interface NeededSoonDeal {
  customerName: string;
  dealTitle: string;
  /** Already formatted, e.g. "Tue 20 Oct". */
  neededBy: string;
  stageName: string;
  url?: string;
}

export interface FollowUpsDigestTemplateData {
  firstName?: string | null;
  /** The stores these come from, for "at Ivory Lane" or "across …". */
  storeNames: string[];
  /** Totals, which can run past the rows listed. */
  overdueCount: number;
  todayCount: number;
  overdue: FollowUpsDigestRow[];
  today: FollowUpsDigestRow[];
  neededSoon: NeededSoonDeal[];
  followUpsUrl?: string;
  settingsUrl?: string;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

function joinNames(names: string[]) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The subject and headline, from the totals. */
export function followUpsDigestSubject(d: FollowUpsDigestTemplateData) {
  const { overdueCount: over, todayCount: today } = d;
  if (!over && !today) {
    return d.neededSoon.length === 1
      ? "A deal needed soon isn't confirmed yet"
      : `${d.neededSoon.length} deals needed soon aren't confirmed yet`;
  }
  if (!over) return `${plural(today, 'follow-up')} today`;
  if (!today) return plural(over, 'overdue follow-up');
  return `${over + today} follow-ups today, ${over} of them overdue`;
}

function preheader(d: FollowUpsDigestTemplateData) {
  const first = d.overdue[0];
  if (first?.daysOverdue) {
    return `${first.customerName} has waited longest: ${plural(first.daysOverdue, 'day')}.`;
  }
  if (d.today.length) {
    return `Today: ${joinNames(d.today.slice(0, 3).map((r) => r.customerName))}.`;
  }
  const soon = d.neededSoon[0];
  return soon
    ? `${soon.customerName} wants ${soon.dealTitle} by ${soon.neededBy}.`
    : 'Your follow-ups for today.';
}

const plainLink = (label: string, href?: string) =>
  href
    ? `<a href="${esc(href)}" target="_blank" style="color:inherit;text-decoration:none">${esc(label)}</a>`
    : esc(label);

function line(r: FollowUpsDigestRow): ItemLine {
  return {
    name: `${plainLink(r.customerName, r.url)}<span style="font-weight:400;color:${EMAIL_COLORS.muted}"> · ${esc(r.dealTitle)}</span>`,
    detail: `<span style="color:${EMAIL_COLORS.copy}">${esc(r.note?.trim() || 'Follow up')}</span><br>${esc(r.storeName)} · ${esc(r.stageName)}${r.noOwner ? ` · <strong style="color:${EMAIL_COLORS.copy}">No owner yet</strong>` : ''}`,
    amount: r.daysOverdue ? `${plural(r.daysOverdue, 'day')} overdue` : '',
  };
}

function section(
  title: string,
  rows: FollowUpsDigestRow[],
  total: number,
): Maybe<EmailBlock>[] {
  if (!rows.length) return [];
  const more = total - rows.length;
  return [
    { type: 'heading', text: title },
    { type: 'items', lines: rows.map(line) },
    more > 0 && {
      type: 'note',
      html: `And ${esc(plural(more, 'more', 'more'))} in Follow-ups.`,
    },
  ];
}

/** The 8:00 summary to one person: SalesCenta mail about their deals. */
export const followUpsDigestHtml = (d: FollowUpsDigestTemplateData): string => {
  const hello = d.firstName?.trim()
    ? `Good morning, ${esc(d.firstName.trim())}.`
    : 'Good morning.';
  const where = d.storeNames.length
    ? d.storeNames.length === 1
      ? ` at ${esc(d.storeNames[0])}`
      : `, across ${esc(joinNames(d.storeNames))}`
    : '';
  const hasFollowUps = d.overdueCount + d.todayCount > 0;
  const subject = followUpsDigestSubject(d);

  return renderEmail({
    brand: PLATFORM_BRAND,
    title: subject,
    preheader: preheader(d),
    headline: subject,
    intro: hasFollowUps
      ? `${hello} Here's who to get back to today${where}.`
      : d.neededSoon.length === 1
        ? `${hello} This deal is wanted within the week and hasn't reached a confirmed stage yet.`
        : `${hello} These deals are wanted within the week and haven't reached a confirmed stage yet.`,
    blocks: [
      ...section('Overdue', d.overdue, d.overdueCount),
      ...section('Today', d.today, d.todayCount),
      d.neededSoon.length > 0 && {
        type: 'callout',
        tone: 'warning',
        title: 'Needed soon, not confirmed yet',
        html: d.neededSoon
          .map(
            (n) =>
              `${n.url ? `<a href="${esc(n.url)}" target="_blank" style="color:inherit;font-weight:700;text-decoration:none">${esc(n.customerName)}</a>` : strong(n.customerName)}, ${esc(n.dealTitle)}: wanted by ${esc(n.neededBy)}, still at ${esc(n.stageName)}.`,
          )
          .join('<br>'),
      },
      d.followUpsUrl && {
        type: 'button',
        label: 'Open Follow-ups',
        href: d.followUpsUrl,
      },
    ],
    footerNote: `You get this at 8:00 on days you have follow-ups due or deals needed soon, because Follow-ups emails are on.${d.settingsUrl ? ` Change it in ${link('your notification settings', d.settingsUrl)}.` : ''}`,
  });
};
