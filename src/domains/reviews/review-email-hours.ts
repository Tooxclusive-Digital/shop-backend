/**
 * The hours review emails go out, in the company's own time: 10am to 12pm
 * and 1pm to 3pm, when people open them (Tyler, 2026-12-12). Each is an
 * hour a send may start in, so 14 runs until 3pm. Anything due outside
 * them waits for the next one.
 */
const SEND_HOURS: ReadonlySet<number> = new Set([10, 11, 13, 14]);

const DEFAULT_ZONE = 'Africa/Lagos';

function hourIn(timeZone: string, at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(at),
  );
}

/**
 * Whether review emails may go out now for a company. UTC is what a
 * company has until someone picks a timezone (signup doesn't ask), so it
 * reads as Lagos, as does a name that isn't a timezone.
 */
export function isReviewEmailHour(
  timezone: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const zone = !timezone || timezone === 'UTC' ? DEFAULT_ZONE : timezone;
  let hour: number;
  try {
    hour = hourIn(zone, now);
  } catch {
    hour = hourIn(DEFAULT_ZONE, now);
  }
  return SEND_HOURS.has(hour);
}
