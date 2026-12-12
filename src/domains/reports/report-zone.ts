/**
 * The timezone, safe to inline into SQL.
 *
 * It has to be inlined rather than bound as a parameter: Postgres matches
 * GROUP BY against SELECT by expression text, and a bound value produces
 * $1 in one and $2 in the other, so it rejects them as different
 * expressions. Inlining means validating — an IANA zone is letters,
 * digits and /+_- only, and anything else falls back to UTC rather than
 * reaching the query.
 */
export function safeZone(zone: string | undefined): string {
  if (!zone || !/^[A-Za-z0-9/_+-]{1,64}$/.test(zone)) return 'UTC';
  return zone;
}
