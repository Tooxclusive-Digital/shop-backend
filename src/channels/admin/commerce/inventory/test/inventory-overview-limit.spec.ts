import { InventoryController } from '../inventory.controller';

/**
 * Admin and the app read a location's whole list in one go, so the list
 * never returns fewer than 1,000 rows, whatever a client asks for. The
 * app's low-stock strip still asks for 200.
 */
function list(limit?: string) {
  const getInventoryOverview = jest.fn().mockResolvedValue([]);
  const controller = Object.assign(
    Object.create(InventoryController.prototype),
    { stockService: { getInventoryOverview } },
  ) as InventoryController;

  void controller.getInventoryOverview(
    { companyId: 'company-1' } as any,
    undefined,
    undefined,
    undefined,
    limit,
    undefined,
    'store-1',
  );

  return getInventoryOverview.mock.calls[0][1].limit;
}

describe('InventoryController overview limit', () => {
  it.each([
    ['nothing', undefined, 1000],
    ['200', '200', 1000],
    ['1000', '1000', 1000],
    ['rubbish', 'abc', 1000],
    ['more than the minimum', '5000', 5000],
  ])('asked for %s', (_label, limit, expected) => {
    expect(list(limit)).toBe(expected);
  });
});
