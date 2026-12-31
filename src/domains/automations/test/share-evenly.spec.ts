import { shareEvenly } from '../share-evenly';

const own = (owner: string | null, n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${owner ?? 'none'}${from + i}`,
    ownerId: owner,
  }));

const counts = (
  items: { id: string; ownerId: string | null }[],
  moves: { id: string; to: string }[],
) => {
  const to = new Map(moves.map((m) => [m.id, m.to]));
  const out: Record<string, number> = {};
  for (const i of items) {
    const who = to.get(i.id) ?? i.ownerId ?? 'nobody';
    out[who] = (out[who] ?? 0) + 1;
  }
  return out;
};

describe('sharing deals out', () => {
  it('evens out one person with most of them, moving as few as it can', () => {
    const items = [...own('tobi', 10), ...own('ngozi', 2), ...own('ada', 1)];
    const moves = shareEvenly(items, ['tobi', 'ngozi', 'ada']);
    const after = counts(items, moves);
    expect(Object.values(after).sort()).toEqual([4, 4, 5]);
    expect(moves).toHaveLength(5);
  });

  it('keeps the biggest with the person who has them', () => {
    const moves = shareEvenly(own('tobi', 4), ['tobi', 'ngozi']);
    expect(moves.map((m) => m.id).sort()).toEqual(['tobi2', 'tobi3']);
  });

  it('gives ones nobody owns to whoever has least', () => {
    const items = [...own('tobi', 2), ...own(null, 2)];
    const moves = shareEvenly(items, ['tobi', 'ngozi']);
    expect(moves.every((m) => m.to === 'ngozi')).toBe(true);
  });

  it('leaves alone people who weren’t picked, and an even split', () => {
    const items = [...own('ada', 5), ...own('tobi', 1), ...own('ngozi', 1)];
    expect(shareEvenly(items, ['tobi', 'ngozi'])).toEqual([]);
    expect(shareEvenly(items, [])).toEqual([]);
  });
});
