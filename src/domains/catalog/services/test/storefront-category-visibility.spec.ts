import { visibleStorefrontCategories } from '../storefront-category-visibility';

/**
 * The storefront's collection list used to ignore the admin's Active
 * switch, so a collection created "hidden for now" still showed. These
 * pin which rows a shopper sees and what hasChildren says about them.
 */
describe('visibleStorefrontCategories', () => {
  const row = (id: string, parentId: string | null, isActive = true) => ({
    id,
    parentId,
    isActive,
    name: id,
  });

  it('drops an inactive collection', () => {
    const out = visibleStorefrontCategories([
      row('bath', null),
      row('laundry', null, false),
    ]);
    expect(out.map((r) => r.id)).toEqual(['bath']);
  });

  it('drops everything under a hidden collection, at any depth', () => {
    const out = visibleStorefrontCategories([
      row('kitchen', null),
      row('tableware', 'kitchen', false),
      row('glassware', 'tableware'),
      row('wine-glasses', 'glassware'),
      row('table-linen', 'kitchen'),
    ]);
    expect(out.map((r) => r.id)).toEqual(['kitchen', 'table-linen']);
  });

  it('counts only visible children in hasChildren', () => {
    const out = visibleStorefrontCategories([
      row('bath', null),
      row('laundry', 'bath'),
      row('steamers', 'laundry', false),
      row('dryers', 'laundry', false),
      row('bath-linen', 'bath'),
      row('towels', 'bath-linen'),
    ]);
    const hasChildren = Object.fromEntries(
      out.map((r) => [r.id, r.hasChildren]),
    );
    expect(hasChildren).toEqual({
      bath: true,
      laundry: false,
      'bath-linen': true,
      towels: false,
    });
  });

  it('keeps a row whose parent is not in the list, as before', () => {
    const out = visibleStorefrontCategories([row('orphan', 'gone')]);
    expect(out).toEqual([
      { id: 'orphan', parentId: 'gone', name: 'orphan', hasChildren: false },
    ]);
  });

  it('keeps the order it was given and leaves isActive out', () => {
    const out = visibleStorefrontCategories([
      row('b', null),
      row('a', null),
      row('c', 'a'),
    ]);
    expect(out.map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(out[0]).not.toHaveProperty('isActive');
  });

  it('does not loop forever on a parent cycle', () => {
    const out = visibleStorefrontCategories([row('x', 'y'), row('y', 'x')]);
    expect(out.map((r) => r.id)).toEqual(['x', 'y']);
  });
});
