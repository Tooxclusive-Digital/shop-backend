/**
 * `?channel=pos,manual` → `['pos', 'manual']`. Order channels are short
 * lowercase words (`orders.channel` is varchar(16)), so anything else is
 * dropped rather than passed into a query. Nothing left means every
 * channel.
 */
export function parseChannels(raw?: string | null): string[] | undefined {
  if (!raw) return undefined;
  const channels = [
    ...new Set(
      raw
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter((c) => /^[a-z_]{1,16}$/.test(c)),
    ),
  ].slice(0, 12);
  return channels.length ? channels : undefined;
}

/** For cache keys: the same channels in any order share one entry. */
export function channelsKey(channels?: string[]) {
  return channels?.length ? [...channels].sort().join('+') : 'all';
}
