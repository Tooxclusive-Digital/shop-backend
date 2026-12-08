export type CategoryVisibilityRow = {
  id: string;
  parentId: string | null;
  isActive: boolean;
};

/**
 * The collections a shopper can see: active ones whose ancestors are all
 * active. A hidden collection drops out together with everything under it,
 * so switching off a heading in the admin hides its whole branch.
 *
 * hasChildren counts visible children only. A heading whose children are
 * all hidden reads as a leaf, so the menu doesn't offer an empty drill-down.
 *
 * A parent that isn't in `rows` (deleted, or from another store) ends the
 * walk, and the row is judged on what was found. That is how those rows
 * behaved before visibility was checked. Order follows `rows`.
 */
export function visibleStorefrontCategories<T extends CategoryVisibilityRow>(
  rows: T[],
): Array<Omit<T, 'isActive'> & { hasChildren: boolean }> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const verdict = new Map<string, boolean>();

  const isVisible = (row: T): boolean => {
    const known = verdict.get(row.id);
    if (known !== undefined) return known;

    // Walk up until a hidden collection, a known verdict, the top, or a
    // parent we can't see. `path` also stops a parent loop from spinning.
    const path: string[] = [];
    let current: T | undefined = row;
    let visible = true;
    while (current) {
      const cached = verdict.get(current.id);
      if (cached !== undefined) {
        visible = cached;
        break;
      }
      if (path.includes(current.id)) break;
      path.push(current.id);
      if (!current.isActive) {
        visible = false;
        break;
      }
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }

    for (const id of path) verdict.set(id, visible);
    return visible;
  };

  const visibleRows = rows.filter(isVisible);
  const visibleParents = new Set(
    visibleRows.map((r) => r.parentId).filter((id): id is string => !!id),
  );

  return visibleRows.map(({ isActive: _isActive, ...rest }) => ({
    ...rest,
    hasChildren: visibleParents.has(rest.id),
  }));
}
