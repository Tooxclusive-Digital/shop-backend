import {
  endOfDay,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  startOfDay,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subDays,
  subMonths,
  subQuarters,
  subYears,
} from 'date-fns';

/**
 * The date range a report covers.
 *
 * Presets rather than only free dates because a merchant almost always
 * wants "last month" or "this year" — making them type two dates for the
 * common case is friction, and hand-picked ranges are where off-by-one
 * errors creep in (Jan 31 vs Feb 1 as the boundary).
 *
 * "Custom" stays available for everything else.
 */
export type ReportDatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'last_quarter'
  | 'this_year'
  | 'last_year'
  | 'last_7_days'
  | 'last_30_days'
  | 'last_90_days'
  | 'custom';

export type ReportDateRange = { from: Date; to: Date };

/**
 * Ranges are inclusive of both ends: `to` is the end of that day, not
 * midnight at its start. A report for "1–31 March" that silently excluded
 * everything after midnight on the 31st would under-report a full day.
 */
export function resolveDateRange(
  preset: ReportDatePreset,
  custom?: { from?: Date | string; to?: Date | string },
  now: Date = new Date(),
): ReportDateRange {
  switch (preset) {
    case 'today':
      return { from: startOfDay(now), to: endOfDay(now) };

    case 'yesterday': {
      const d = subDays(now, 1);
      return { from: startOfDay(d), to: endOfDay(d) };
    }

    case 'this_week':
      // Monday start: the ISO convention, and how a business week reads
      // in the markets this platform serves.
      return {
        from: startOfDay(subDays(now, (now.getDay() + 6) % 7)),
        to: endOfDay(now),
      };

    case 'this_month':
      return { from: startOfMonth(now), to: endOfDay(now) };

    case 'last_month': {
      const d = subMonths(now, 1);
      return { from: startOfMonth(d), to: endOfMonth(d) };
    }

    case 'this_quarter':
      return { from: startOfQuarter(now), to: endOfDay(now) };

    case 'last_quarter': {
      const d = subQuarters(now, 1);
      return { from: startOfQuarter(d), to: endOfQuarter(d) };
    }

    case 'this_year':
      // To today, not to year end: a report for "this year" should not
      // claim to cover months that have not happened.
      return { from: startOfYear(now), to: endOfDay(now) };

    case 'last_year': {
      const d = subYears(now, 1);
      return { from: startOfYear(d), to: endOfYear(d) };
    }

    case 'last_7_days':
      return { from: startOfDay(subDays(now, 6)), to: endOfDay(now) };

    case 'last_30_days':
      return { from: startOfDay(subDays(now, 29)), to: endOfDay(now) };

    case 'last_90_days':
      return { from: startOfDay(subDays(now, 89)), to: endOfDay(now) };

    case 'custom': {
      if (!custom?.from || !custom?.to) {
        throw new Error('Custom range requires both from and to dates');
      }
      const from = startOfDay(new Date(custom.from));
      const to = endOfDay(new Date(custom.to));
      if (from > to) {
        throw new Error('Range start must not be after the end');
      }
      return { from, to };
    }

    default:
      return { from: startOfMonth(now), to: endOfDay(now) };
  }
}

/** Labels for the UI's range picker, in the order they should appear. */
export const REPORT_DATE_PRESETS: ReadonlyArray<{
  value: ReportDatePreset;
  label: string;
}> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'last_quarter', label: 'Last quarter' },
  { value: 'this_year', label: 'This year' },
  { value: 'last_year', label: 'Last year' },
  { value: 'custom', label: 'Custom range' },
] as const;
