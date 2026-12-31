/**
 * Shares deals out between people so each ends up with about the same.
 * As few change hands as possible: ones nobody owns go to whoever has
 * least, then whoever has most passes theirs on until it's even. `items`
 * come biggest first, and the smallest are passed on first, so people
 * keep the sales they've put the most into.
 */
export function shareEvenly(
  items: { id: string; ownerId: string | null }[],
  people: string[],
): { id: string; to: string }[] {
  const team = [...new Set(people)];
  if (!team.length) return [];
  const has = new Map<string, string[]>(team.map((p) => [p, []]));
  const moves: { id: string; to: string }[] = [];

  const least = () =>
    team.reduce((a, b) => (has.get(b)!.length < has.get(a)!.length ? b : a));
  const most = () =>
    team.reduce((a, b) => (has.get(b)!.length > has.get(a)!.length ? b : a));

  for (const i of items) {
    if (i.ownerId && has.has(i.ownerId)) has.get(i.ownerId)!.push(i.id);
  }
  for (const i of items) {
    if (i.ownerId) continue;
    const to = least();
    has.get(to)!.push(i.id);
    moves.push({ id: i.id, to });
  }
  for (;;) {
    const from = most();
    const to = least();
    if (has.get(from)!.length - has.get(to)!.length < 2) break;
    const id = has.get(from)!.pop()!;
    has.get(to)!.unshift(id);
    const already = moves.find((m) => m.id === id);
    if (already) already.to = to;
    else moves.push({ id, to });
  }
  return moves;
}
