/**
 * Region names reach us from two lists that don't agree: the admin picks
 * from country-state-city ("Abuja Federal Capital Territory") or free text,
 * while the storefront checkout sends its own list ("FCT"). Compare on a
 * normalized key so the same place matches however it was spelled.
 */

// Keys are already normalized (see regionKey).
const REGION_ALIASES: Record<string, string> = {
  abuja: 'fct',
  'federal capital territory': 'fct',
  'abuja federal capital territory': 'fct',
};

export function regionKey(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/ state$/, '');
  return REGION_ALIASES[key] ?? key;
}

type Coverage = { countryCode: string | null; states: string[] | null };

/**
 * Whether an option delivers to this shopper. An option with no country
 * covers every country, and one with no regions covers every region —
 * the catch-all the admin shows as "Any country" / "All of <country>".
 */
export function coversDestination(
  option: Coverage,
  dest: { state?: string; countryCode?: string },
): boolean {
  if (dest.countryCode && option.countryCode) {
    if (option.countryCode !== dest.countryCode) return false;
  }

  const states = option.states ?? [];
  if (!dest.state?.trim() || states.length === 0) return true;

  const wanted = regionKey(dest.state);
  return states.some((s) => regionKey(s) === wanted);
}
