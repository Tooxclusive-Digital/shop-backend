import { BadRequestException } from '@nestjs/common';
import { CartItemMutationService } from '../cart-item-mutation.service';

// onlineOriginFor only needs the location list, so it runs against a
// stand-in rather than a fully wired CartItemMutationService.
const proto = CartItemMutationService.prototype as any;

const standIn = (locationIds: string[], most = new Map<string, number>()) => ({
  availability: {
    getOnlineLocationIds: jest.fn().mockResolvedValue(locationIds),
    mostOneOrderCanTake: jest.fn().mockResolvedValue(most),
  },
});

const refuseAll = () =>
  jest.fn(async () => {
    throw new BadRequestException('Insufficient stock for selected item');
  });

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return (err as BadRequestException).getResponse();
  }
  throw new Error('expected a refusal');
};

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

  it('says the most one order can take when a variant is named', async () => {
    // 4 at the warehouse and 1 in Lekki: no shop can send 5, one can send 4.
    const self = standIn(['warehouse', 'lekki'], new Map([['pewter', 4]]));

    expect(
      await refusal(
        proto.onlineOriginFor.call(self, 'company-1', 'store-1', refuseAll(), {
          variantId: 'pewter',
          inCart: 0,
        }),
      ),
    ).toEqual({
      code: 'STOCK_LIMIT',
      message: 'Only 4 can be sent in one order.',
      max: 4,
    });
    expect(self.availability.mostOneOrderCanTake).toHaveBeenCalledWith(
      'company-1',
      ['pewter'],
      ['warehouse', 'lekki'],
    );
  });

  it('counts what is in the cart already, and says when there is none', async () => {
    expect(
      await refusal(
        proto.onlineOriginFor.call(
          standIn(['warehouse'], new Map([['pewter', 4]])),
          'company-1',
          'store-1',
          refuseAll(),
          { variantId: 'pewter', inCart: 3 },
        ),
      ),
    ).toMatchObject({
      message:
        'Only 4 can be sent in one order, and 3 are in your cart already.',
    });
    expect(
      await refusal(
        proto.onlineOriginFor.call(
          standIn(['warehouse'], new Map([['pewter', 0]])),
          'company-1',
          'store-1',
          refuseAll(),
          { variantId: 'pewter', inCart: 0 },
        ),
      ),
    ).toEqual({
      code: 'STOCK_LIMIT',
      message: 'This is out of stock.',
      max: 0,
    });
  });
});
