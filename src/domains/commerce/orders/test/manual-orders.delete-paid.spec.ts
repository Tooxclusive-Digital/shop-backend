import { BadRequestException } from '@nestjs/common';
import { ManualOrdersService } from '../manual-orders.service';

// A draft or pending order with money on it can't be deleted: the payment
// would be left belonging to nothing.
describe('ManualOrdersService.deleteManualOrder', () => {
  let results: unknown[][];
  let tx: any;
  let db: any;
  let stock: { releaseOrderReservationsInTx: jest.Mock };
  let service: ManualOrdersService;

  beforeEach(() => {
    results = [];
    tx = {
      select: jest.fn(() => tx),
      from: jest.fn(() => tx),
      where: jest.fn(() => tx),
      for: jest.fn(() => tx),
      limit: jest.fn(() => tx),
      execute: jest.fn(() => Promise.resolve(results.shift() ?? [])),
      insert: jest.fn(() => tx),
      values: jest.fn(() => tx),
      delete: jest.fn(() => tx),
    };
    db = { transaction: jest.fn((cb: (t: any) => unknown) => cb(tx)) };
    stock = { releaseOrderReservationsInTx: jest.fn() };
    service = new ManualOrdersService(
      db,
      { bumpCompanyVersion: jest.fn() } as any,
      { logAction: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    (service as any).stock = stock;
  });

  const order = (status: string) => ({
    id: 'order-1',
    companyId: 'company-1',
    orderNumber: 'ORD-000226',
    channel: 'manual',
    status,
  });

  it.each(['draft', 'pending_payment'])(
    'refuses a %s order that has a payment',
    async (status) => {
      results = [[order(status)], [{ id: 'payment-1' }]];

      await expect(
        service.deleteManualOrder('company-1', 'order-1'),
      ).rejects.toThrow(
        new BadRequestException(
          "ORD-000226 has a payment on it, so it can't be deleted. Cancel it instead, and refund the customer if you need to.",
        ),
      );
      expect(stock.releaseOrderReservationsInTx).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
    },
  );
});
