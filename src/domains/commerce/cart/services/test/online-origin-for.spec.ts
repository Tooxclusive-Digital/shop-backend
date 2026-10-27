import { BadRequestException } from '@nestjs/common';
import { CartItemMutationService } from '../cart-item-mutation.service';

// onlineOriginFor only needs the location list, so it runs against a
// stand-in rather than a fully wired CartItemMutationService.
const proto = CartItemMutationService.prototype as any;

const standIn = (locationIds: string[]) => ({
  availability: {
    getOnlineLocationIds: jest.fn().mockResolvedValue(locationIds),
  },
});

describe('CartItemMutationService.onlineOriginFor', () => {
  it('takes the first location, warehouse first, that has the stock', async () => {
    const check = jest.fn(async (locationId: string) => {
      if (locationId === 'warehouse') {
        throw new BadRequestException('Insufficient stock for selected item');
      }
    });

    await expect(
      proto.onlineOriginFor.call(
        standIn(['warehouse', 'lekki', 'abuja']),
        'company-1',
        'store-1',
        check,
      ),
    ).resolves.toBe('lekki');
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('refuses with the stock message when no location has it', async () => {
    const check = jest.fn(async () => {
      throw new BadRequestException('Insufficient stock for selected item');
    });

    await expect(
      proto.onlineOriginFor.call(
        standIn(['warehouse', 'lekki']),
        'company-1',
        'store-1',
        check,
      ),
    ).rejects.toThrow('Insufficient stock for selected item');
  });

  it('refuses when no location ships online orders', async () => {
    await expect(
      proto.onlineOriginFor.call(
        standIn([]),
        'company-1',
        'store-1',
        jest.fn(),
      ),
    ).rejects.toThrow('This store is not taking online orders right now.');
  });

  it("doesn't swallow an error that isn't about stock", async () => {
    const check = jest.fn().mockRejectedValue(new Error('db down'));

    await expect(
      proto.onlineOriginFor.call(
        standIn(['warehouse', 'lekki']),
        'company-1',
        'store-1',
        check,
      ),
    ).rejects.toThrow('db down');
    expect(check).toHaveBeenCalledTimes(1);
  });
});
