/** Formatting shared by the email templates. */
import { esc, mailto, tel } from '../layout';

export function bookingTimes(d: {
  startAt: string;
  endAt?: string | null;
  timezone?: string | null;
  locale?: string | null;
}): { dateLine: string; timeLine: string; startTime: string } {
  const locale = d.locale || 'en-GB';
  const timeZone = d.timezone || undefined;
  const dateFmt = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone,
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });
  const start = new Date(d.startAt);
  const startTime = timeFmt.format(start);
  return {
    dateLine: dateFmt.format(start),
    timeLine: d.endAt
      ? `${startTime} – ${timeFmt.format(new Date(d.endAt))}`
      : startTime,
    startTime,
  };
}

export function formatDeadline(
  iso: string,
  d: { timezone?: string | null; locale?: string | null },
): string {
  return new Intl.DateTimeFormat(d.locale || 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: d.timezone || undefined,
  }).format(new Date(iso));
}

export function money(minor: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

/** "Africa/Lagos" reads as "Africa / Lagos" under the time. */
export function zoneLabel(timezone?: string | null): string | undefined {
  return timezone ? timezone.replace(/_/g, ' ').replace('/', ' / ') : undefined;
}

/** The store's email and phone as links, for "reach us at" lines. */
export function contactLinks(
  email?: string | null,
  phone?: string | null,
): string[] {
  return [email ? mailto(email) : '', phone ? tel(phone) : ''].filter(Boolean);
}

export function reachUs(contact: string[], fallback: string): string {
  return contact.length
    ? `Reach us at ${contact.join(' or ')}.`
    : esc(fallback);
}

/** An amount in major units (naira, not kobo), e.g. "₦45,000.00". */
export function formatAmount(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale = 'en-NG',
): string {
  const n = Number(amount);
  if (amount == null || amount === '' || !Number.isFinite(n)) return '—';
  const code = currency || 'NGN';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    }).format(n);
  } catch {
    return `${code} ${n.toLocaleString(locale, { minimumFractionDigits: 2 })}`;
  }
}

/** "13 Oct 2026, 11:24", or "—" when there's no date. */
export function formatDateTime(
  iso: string | null | undefined,
  locale = 'en-NG',
  timeZone = 'Africa/Lagos',
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  });
}
