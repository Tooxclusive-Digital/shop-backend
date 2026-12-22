/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { POSService, buildPosDaySummary } from '../pos.service';
import { ManualOrdersService } from '../manual-orders.service';
import { OrdersService } from '../orders.service';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { PaymentService } from 'src/domains/finance/payment/services/payment.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { InventoryStockService } from '../../inventory/services/inventory-stock.service';
import { InventoryLedgerService } from '../../inventory/services/inventory-ledger.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { POSCheckoutInput } from '../input/pos-checkout.type';
import { User } from 'src/domains/iam/types/user.type';

// ── Static mocks ──────────────────────────────────────────────────────────────

const mockTx = {
  execute: jest.fn().mockResolvedValue(undefined),
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockResolvedValue(undefined),
  query: {
    inventoryLocations: {
      findFirst: jest.fn().mockResolvedValue({ storeId: 'store-1' }),
    },
  },
};

const mockDb = {
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockReturnThis(),
  returning: jest.fn().mockResolvedValue([]),
  execute: jest.fn().mockResolvedValue([]),
  transaction: jest.fn(),
};

const mockCacheService = {
  bumpCompanyVersion: jest.fn().mockResolvedValue(undefined),
};

const mockManualOrders = {
  createManualOrder: jest.fn(),
  addItem: jest.fn().mockResolvedValue(undefined),
  addCustomItem: jest.fn().mockResolvedValue(undefined),
  applyDiscount: jest.fn().mockResolvedValue(undefined),
  submitForPayment: jest.fn().mockResolvedValue(undefined),
  syncInvoiceAfterItems: jest.fn(),
  recalculateTotals: jest.fn().mockResolvedValue(undefined),
  isInvoicingEnabled: jest.fn(),
  recalculateTotalsWithTax: jest.fn().mockResolvedValue(undefined),
  holdStock: jest.fn(),
};

const mockOrdersService = {
  updateShippingFee: jest.fn().mockResolvedValue(undefined),
};

const mockInvoiceService = {
  issueInvoice: jest.fn(),
  recalculateDraftTotals: jest.fn().mockResolvedValue(undefined),
};

const mockPaymentService = {
  recordInvoicePayment: jest.fn(),
  recordOrderPayment: jest.fn(),
};

const mockNotifications = {
  create: jest.fn().mockResolvedValue(undefined),
};

const mockStock = {
  reserveForOrderInTx: jest.fn().mockResolvedValue(undefined),
  fulfillOrderReservationsInTx: jest.fn().mockResolvedValue(undefined),
  releaseOrderReservationsInTx: jest.fn().mockResolvedValue(undefined),
};

const mockLedger = {
  logInTx: jest.fn().mockResolvedValue(undefined),
};

const mockLoyalty = {
  quoteRedemption: jest.fn(),
  burnPointsForOrder: jest.fn().mockResolvedValue(undefined),
  creditForOrder: jest.fn().mockResolvedValue(undefined),
};

// ── Fixtures ──────────────────────────────────────────────────────────────────

const COMPANY = 'company-1';
const STORE = 'store-1';
const ORDER_ID = 'order-1';
const ORDER_NUMBER = 'POS-0001';
const LOCATION = 'location-1';

const actor = { id: 'user-1' } as User;

const mockOrder = { id: ORDER_ID, orderNumber: ORDER_NUMBER };

const mockInvoice = { id: 'invoice-1' };

const mockIssuedInvoice = { id: 'invoice-1', totalMinor: 500_000 }; // ₦5,000.00

const baseDto: POSCheckoutInput = {
  storeId: STORE,
  originInventoryLocationId: LOCATION,
  applyVat: false,
  items: [{ variantId: 'variant-1', quantity: 2, unitPrice: 2500 }],
  customItems: [],
  discounts: [],
  paymentMethod: 'cash',
};

const storeTax = {
  id: 'tax-1',
  name: 'VAT',
  rateBps: 750,
  isInclusive: true,
  isActive: true,
  applyToPos: true,
  storeId: STORE,
  isDefault: false,
};

const companyDefaultTax = {
  ...storeTax,
  id: 'tax-default',
  storeId: null,
  isDefault: true,
};

function resetMocks() {
  jest.clearAllMocks();

  mockTx.execute.mockResolvedValue(undefined);
  mockTx.select.mockReturnThis();
  mockTx.from.mockReturnThis();
  mockTx.limit.mockReturnThis();
  mockTx.update.mockReturnThis();
  mockTx.set.mockReturnThis();
  mockTx.where.mockReturnThis();
  mockTx.insert.mockReturnThis();
  mockTx.values.mockResolvedValue(undefined);
  mockTx.query.inventoryLocations.findFirst.mockResolvedValue({
    storeId: 'store-1',
  });

  mockDb.select.mockReturnThis();
  mockDb.from.mockReturnThis();
  mockDb.where.mockReturnThis();
  mockDb.orderBy.mockReturnThis();
  mockDb.limit.mockReturnThis();
  mockDb.update.mockReturnThis();
  mockDb.set.mockReturnThis();
  mockDb.insert.mockReturnThis();
  mockDb.values.mockReturnThis();
  mockDb.returning.mockResolvedValue([]);
  mockDb.execute.mockResolvedValue([]); // default: no tax row found
  mockDb.transaction.mockImplementation(
    async (fn: (tx: typeof mockTx) => Promise<any>) => fn(mockTx),
  );

  mockCacheService.bumpCompanyVersion.mockResolvedValue(undefined);

  mockManualOrders.createManualOrder.mockResolvedValue(mockOrder);
  mockManualOrders.addItem.mockResolvedValue(undefined);
  mockManualOrders.addCustomItem.mockResolvedValue(undefined);
  mockManualOrders.applyDiscount.mockResolvedValue(undefined);
  mockManualOrders.submitForPayment.mockResolvedValue(undefined);
  mockManualOrders.syncInvoiceAfterItems.mockResolvedValue(mockInvoice);
  mockManualOrders.recalculateTotals.mockResolvedValue(undefined);
  // Invoicing on by default — the existing tests cover the invoice path;
  // the "invoicing plugin off" block below flips it.
  mockManualOrders.isInvoicingEnabled.mockResolvedValue(true);
  mockManualOrders.recalculateTotalsWithTax.mockResolvedValue(undefined);
  mockManualOrders.holdStock.mockResolvedValue({ held: true, shortfalls: [] });

  mockOrdersService.updateShippingFee.mockResolvedValue(undefined);

  mockInvoiceService.issueInvoice.mockResolvedValue(mockIssuedInvoice);
  mockInvoiceService.recalculateDraftTotals.mockResolvedValue(undefined);

  mockPaymentService.recordInvoicePayment.mockResolvedValue({
    paymentId: 'payment-1',
    receiptId: 'receipt-1',
    receipt: { receiptNumber: 'RCT-0001' },
  });
  mockPaymentService.recordOrderPayment.mockResolvedValue({
    paymentId: 'payment-2',
    receipt: { id: 'receipt-2', receiptNumber: 'RCT-LAG-000001' },
  });

  mockNotifications.create.mockResolvedValue(undefined);

  mockStock.reserveForOrderInTx.mockResolvedValue(undefined);
  mockStock.fulfillOrderReservationsInTx.mockResolvedValue(undefined);
  mockStock.releaseOrderReservationsInTx.mockResolvedValue(undefined);

  mockLedger.logInTx.mockResolvedValue(undefined);

  mockLoyalty.quoteRedemption.mockResolvedValue({ discountMinor: 0 });
  mockLoyalty.burnPointsForOrder.mockResolvedValue(undefined);
}

describe('POSService', () => {
  let service: POSService;

  beforeEach(async () => {
    resetMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        POSService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: CacheService, useValue: mockCacheService },
        { provide: ManualOrdersService, useValue: mockManualOrders },
        { provide: OrdersService, useValue: mockOrdersService },
        { provide: InvoiceService, useValue: mockInvoiceService },
        { provide: PaymentService, useValue: mockPaymentService },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: InventoryStockService, useValue: mockStock },
        { provide: LoyaltyService, useValue: mockLoyalty },
        { provide: InventoryLedgerService, useValue: mockLedger },
      ],
    }).compile();

    service = module.get<POSService>(POSService);
  });

  // ── checkout: order creation and aborted-order cleanup ───────────────────────

  describe('checkout — aborted-order cleanup', () => {
    it('deletes the half-built order when checkout fails before payment is recorded', async () => {
      mockManualOrders.addItem.mockRejectedValueOnce(new Error('boom'));

      await expect(service.checkout(COMPANY, baseDto, actor)).rejects.toThrow(
        'boom',
      );

      // deleteAbortedOrder runs its own transaction with raw DELETE statements
      expect(mockDb.transaction).toHaveBeenCalled();
      expect(mockTx.execute).toHaveBeenCalled();
    });

    it('gives back the stock the lines already added were holding', async () => {
      // Two lines: the first went in (and reserved its stock), the
      // second is out of stock.
      mockManualOrders.addItem
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Insufficient sellable stock'));

      await expect(
        service.checkout(
          COMPANY,
          {
            ...baseDto,
            items: [
              { variantId: 'variant-1', quantity: 2, unitPrice: 2500 },
              { variantId: 'variant-2', quantity: 1, unitPrice: 1000 },
            ],
          },
          actor,
        ),
      ).rejects.toThrow('Insufficient sellable stock');

      expect(mockStock.releaseOrderReservationsInTx).toHaveBeenCalledWith(
        mockTx,
        COMPANY,
        ORDER_ID,
      );
      // Released before the order itself is deleted.
      const releasedAt =
        mockStock.releaseOrderReservationsInTx.mock.invocationCallOrder[0];
      const firstDelete = mockTx.execute.mock.invocationCallOrder[0];
      expect(releasedAt).toBeLessThan(firstDelete);
    });

    it('does not delete the order when failure happens after payment was recorded', async () => {
      mockPaymentService.recordInvoicePayment.mockResolvedValueOnce({
        paymentId: 'payment-1',
        receiptId: 'receipt-1',
        receipt: { receiptNumber: 'RCT-0001' },
      });
      // Fail on the fulfillment step, which runs after payment is recorded
      mockStock.reserveForOrderInTx.mockRejectedValueOnce(
        new Error('stock error'),
      );

      await expect(service.checkout(COMPANY, baseDto, actor)).rejects.toThrow(
        'stock error',
      );

      // The transaction call count should only be from the fulfillment
      // step's own tx (via mockDb.transaction), not a second cleanup tx —
      // deleteAbortedOrder is gated on paymentRecorded, which onPaymentRecorded
      // already flipped by this point.
      const deleteCalls = mockTx.execute.mock.calls.filter((c) =>
        String(c[0]).includes('DELETE FROM orders'),
      );
      expect(deleteCalls).toHaveLength(0);
    });

    it('links an existing customerId to the order immediately on creation', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1' },
        actor,
      );

      expect(mockDb.update).toHaveBeenCalled();
      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: 'customer-1' }),
      );
    });
  });

  // ── completeCheckout: fulfillment model branching ─────────────────────────────

  describe('checkout — fulfillmentModel branching', () => {
    it('stock_first (default/undefined): records payment and reserves+fulfills stock', async () => {
      const result = await service.checkout(COMPANY, baseDto, actor);

      expect(mockPaymentService.recordInvoicePayment).toHaveBeenCalled();
      expect(mockStock.reserveForOrderInTx).toHaveBeenCalledWith(
        mockTx,
        COMPANY,
        ORDER_ID,
        LOCATION,
        'variant-1',
        2,
        expect.stringContaining('POS sale'),
      );
      expect(mockStock.fulfillOrderReservationsInTx).toHaveBeenCalledWith(
        mockTx,
        COMPANY,
        ORDER_ID,
      );
      expect(mockTx.update).toHaveBeenCalled(); // order marked fulfilled, inside the fulfillment tx
      expect(result.fulfillmentModel).toBe('stock_first');
      expect(result.paymentId).toBe('payment-1');
      expect(result.receiptId).toBe('receipt-1');
      expect(result.receiptNumber).toBe('RCT-0001');
    });

    it('payment_first: skips payment recording and stock reservation entirely', async () => {
      const result = await service.checkout(
        COMPANY,
        { ...baseDto, fulfillmentModel: 'payment_first' },
        actor,
      );

      expect(mockPaymentService.recordInvoicePayment).not.toHaveBeenCalled();
      expect(mockStock.reserveForOrderInTx).not.toHaveBeenCalled();
      expect(mockStock.fulfillOrderReservationsInTx).not.toHaveBeenCalled();
      expect(mockLoyalty.burnPointsForOrder).not.toHaveBeenCalled();

      expect(result.fulfillmentModel).toBe('payment_first');
      expect(result.paymentId).toBeNull();
      expect(result.receiptId).toBeNull();
      expect(result.receiptNumber).toBeNull();
      expect(result.orderId).toBe(ORDER_ID);
      expect(result.invoiceId).toBe(mockIssuedInvoice.id);
      expect(result.totalMinor).toBe(500_000);
      expect(result.totalMajor).toBe(5000);
    });

    it('payment_first forwards dto.fulfillmentModel to createManualOrder as-is', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, fulfillmentModel: 'payment_first' },
        actor,
      );

      expect(mockManualOrders.createManualOrder).toHaveBeenCalledWith(
        COMPANY,
        expect.objectContaining({ fulfillmentModel: 'payment_first' }),
        actor,
      );
    });

    it('payment_first still notifies and bumps the cache version', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, fulfillmentModel: 'payment_first' },
        actor,
      );

      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'payment_received',
          title: 'POS order sent to invoice',
        }),
      );
      expect(mockCacheService.bumpCompanyVersion).toHaveBeenCalledWith(COMPANY);
    });

    it('payment_first takes a deposit against the invoice, leaving the balance', async () => {
      const result: any = await service.checkout(
        COMPANY,
        { ...baseDto, fulfillmentModel: 'payment_first', amountPaid: 2000 },
        actor,
      );

      expect(mockPaymentService.recordInvoicePayment).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceId: mockIssuedInvoice.id,
          amount: 2000,
        }),
        COMPANY,
        actor.id,
      );
      expect(result.paymentId).toBe('payment-1');
      expect(result.receiptNumber).toBe('RCT-0001');
      expect(result.amountPaidMajor).toBe(2000);
      expect(result.balanceMajor).toBe(3000);
      // A deposit fulfils nothing and holds nothing unless asked.
      expect(mockStock.fulfillOrderReservationsInTx).not.toHaveBeenCalled();
      expect(mockManualOrders.holdStock).not.toHaveBeenCalled();
      expect(result.stockHeld).toBe(false);
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'POS deposit taken' }),
      );
    });

    it('payment_first holds stock when the cashier ticks it, with what is short', async () => {
      mockManualOrders.holdStock.mockResolvedValueOnce({
        held: true,
        shortfalls: [{ variantId: 'v-1', quantity: 2, name: 'Flove - Taupe' }],
      });
      const result: any = await service.checkout(
        COMPANY,
        {
          ...baseDto,
          fulfillmentModel: 'payment_first',
          amountPaid: 5000,
          holdStock: true,
        },
        actor,
      );

      expect(mockManualOrders.holdStock).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        actor,
      );
      expect(result.stockHeld).toBe(true);
      expect(result.holdShortfalls).toEqual([
        { variantId: 'v-1', quantity: 2, name: 'Flove - Taupe' },
      ]);
      expect(result.balanceMajor).toBe(0);
    });

    it('payment_first keeps the sale when the hold fails', async () => {
      mockManualOrders.holdStock.mockRejectedValueOnce(
        new Error('Set the fulfilment location before holding stock.'),
      );
      const result: any = await service.checkout(
        COMPANY,
        {
          ...baseDto,
          fulfillmentModel: 'payment_first',
          amountPaid: 1000,
          holdStock: true,
        },
        actor,
      );

      expect(result.orderId).toBe(ORDER_ID);
      expect(result.paymentId).toBe('payment-1');
      expect(result.stockHeld).toBe(false);
      expect(result.holdError).toMatch(/fulfilment location/);
    });

    it('payment_first refuses more than the total', async () => {
      await expect(
        service.checkout(
          COMPANY,
          { ...baseDto, fulfillmentModel: 'payment_first', amountPaid: 6000 },
          actor,
        ),
      ).rejects.toThrow(/more than the order total/);
      expect(mockPaymentService.recordInvoicePayment).not.toHaveBeenCalled();
    });
  });

  // ── Tax application ────────────────────────────────────────────────────────

  describe('checkout — VAT application', () => {
    it('does not touch tax at all when applyVat is false', async () => {
      await service.checkout(COMPANY, { ...baseDto, applyVat: false }, actor);

      // getApplicablePosTax's own select-chain .execute() calls would show
      // up here too if it ran at all — asserting zero calls confirms the
      // lookup itself never happened, not just that no write followed it.
      expect(mockDb.execute).not.toHaveBeenCalled();
      expect(mockManualOrders.recalculateTotals).not.toHaveBeenCalled();
    });

    it('applies the store-specific tax row when one exists', async () => {
      mockDb.execute.mockResolvedValueOnce([storeTax]); // store-scoped lookup hits

      await service.checkout(COMPANY, { ...baseDto, applyVat: true }, actor);

      // Second execute() call is the invoice_lines UPDATE (raw sql).
      expect(mockDb.execute).toHaveBeenCalledTimes(2);
      expect(mockManualOrders.recalculateTotals).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
      );
      expect(mockInvoiceService.recalculateDraftTotals).toHaveBeenCalledWith(
        COMPANY,
        mockInvoice.id,
      );
    });

    it('falls back to the company default tax when no store-specific row exists', async () => {
      mockDb.execute
        .mockResolvedValueOnce([]) // store-scoped lookup: nothing
        .mockResolvedValueOnce([companyDefaultTax]); // company-default lookup: hit

      await service.checkout(COMPANY, { ...baseDto, applyVat: true }, actor);

      expect(mockManualOrders.recalculateTotals).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
      );
    });

    it('skips the invoice_lines write, but still recalculates order totals, when neither store nor default tax exists', async () => {
      mockDb.execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]); // neither lookup hits

      await service.checkout(COMPANY, { ...baseDto, applyVat: true }, actor);

      // Exactly the two lookup calls, and nothing beyond them (no
      // invoice_lines write) — the same spy backs both, so this is a
      // count check rather than "not called at all".
      expect(mockDb.execute).toHaveBeenCalledTimes(2);
      // recalculateTotals is unconditional on dto.applyVat in
      // completeCheckout — it runs even when applyStoreTax found no tax
      // to apply, not just when a tax was actually found.
      expect(mockManualOrders.recalculateTotals).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
      );
    });

    it('getPosTax returns null when no applicable tax exists', async () => {
      mockDb.execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      const result = await service.getPosTax(COMPANY, STORE);

      expect(result).toBeNull();
    });

    it('getPosTax returns the resolved tax shape for the UI', async () => {
      mockDb.execute.mockResolvedValueOnce([storeTax]);

      const result = await service.getPosTax(COMPANY, STORE);

      expect(result).toEqual({
        id: storeTax.id,
        name: storeTax.name,
        rateBps: storeTax.rateBps,
        isInclusive: storeTax.isInclusive,
      });
    });
  });

  // ── Transfer account shown at the till ──────────────────────────────────────

  describe('getPosTransferAccount', () => {
    it('returns null when no account is marked for checkout', async () => {
      mockDb.execute.mockResolvedValueOnce([]);

      await expect(
        service.getPosTransferAccount(COMPANY, STORE),
      ).resolves.toBeNull();
    });

    it('returns the first account, store-specific ones ordered first', async () => {
      const account = {
        bankName: 'GTBank',
        accountName: 'LSA Home Ltd',
        accountNumber: '0123456789',
        sortCode: null,
      };
      mockDb.execute.mockResolvedValueOnce([account]);

      await expect(
        service.getPosTransferAccount(COMPANY, STORE),
      ).resolves.toEqual(account);
      expect(mockDb.limit).toHaveBeenCalledWith(1);
      expect(mockDb.orderBy).toHaveBeenCalledTimes(1);
    });
  });

  // ── Close-of-day summary ────────────────────────────────────────────────────

  describe('getPosDaySummary', () => {
    const FROM = '2026-09-29T00:00:00.000Z';
    const TO = '2026-09-29T18:00:00.000Z';

    it('rejects an invalid or inverted window before querying', async () => {
      await expect(
        service.getPosDaySummary(COMPANY, STORE, 'not-a-date'),
      ).rejects.toThrow('valid dates');
      await expect(
        service.getPosDaySummary(COMPANY, STORE, TO, FROM),
      ).rejects.toThrow('after from');
      expect(mockDb.execute).not.toHaveBeenCalled();
    });

    it('runs one query for money taken and one for refunds', async () => {
      mockDb.execute
        .mockResolvedValueOnce({
          rows: [{ method: 'cash', amount_minor: '500000', count: 3 }],
        })
        .mockResolvedValueOnce({ rows: [] });

      const result = await service.getPosDaySummary(COMPANY, STORE, FROM, TO);

      expect(mockDb.execute).toHaveBeenCalledTimes(2);
      expect(result.totals.takenMinor).toBe(500000);
      expect(result.from).toBe(FROM);
      expect(result.to).toBe(TO);
    });
  });

  describe('buildPosDaySummary', () => {
    const from = new Date('2026-09-29T00:00:00.000Z');
    const to = new Date('2026-09-29T18:00:00.000Z');

    it('always lists cash, POS machine and transfer, in that order', () => {
      const out = buildPosDaySummary([], [], from, to);
      expect(out.methods.map((m) => m.method)).toEqual([
        'cash',
        'pos',
        'bank_transfer',
      ]);
      expect(out.totals).toEqual({
        takenMinor: 0,
        salesCount: 0,
        refundedMinor: 0,
        refundsCount: 0,
        netMinor: 0,
      });
    });

    it('nets refunds against the method of the sale they reversed', () => {
      const out = buildPosDaySummary(
        [
          // bigint columns come back from pg as strings
          { method: 'cash', amount_minor: '1250000', count: 4 },
          { method: 'bank_transfer', amount_minor: '800000', count: 2 },
        ],
        [{ method: 'cash', amount_minor: '250000', count: 1 }],
        from,
        to,
      );

      const cash = out.methods.find((m) => m.method === 'cash')!;
      expect(cash).toEqual({
        method: 'cash',
        takenMinor: 1250000,
        salesCount: 4,
        refundedMinor: 250000,
        refundsCount: 1,
        netMinor: 1000000,
      });
      expect(out.totals.netMinor).toBe(1800000);
      expect(out.totals.refundsCount).toBe(1);
    });

    it('appends methods outside the till three after them', () => {
      const out = buildPosDaySummary(
        [{ method: 'gateway', amount_minor: 100, count: 1 }],
        [],
        from,
        to,
      );
      expect(out.methods.map((m) => m.method)).toEqual([
        'cash',
        'pos',
        'bank_transfer',
        'gateway',
      ]);
    });
  });

  // ── Loyalty discount folding ──────────────────────────────────────────────────

  describe('checkout — loyalty points earned', () => {
    it("credits the picked customer's points for the sale", async () => {
      const result = await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1' },
        actor,
      );

      expect(mockLoyalty.creditForOrder).toHaveBeenCalledWith(
        COMPANY,
        'customer-1',
        ORDER_ID,
        result.totalMajor,
      );
    });

    it('credits nobody for a walk-in sale with no customer', async () => {
      await service.checkout(COMPANY, { ...baseDto, customerId: null }, actor);

      expect(mockLoyalty.creditForOrder).not.toHaveBeenCalled();
    });
  });

  describe('checkout — loyalty redemption', () => {
    it('does not quote redemption when customerId is absent, even with loyaltyPoints set', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, loyaltyPoints: 100 },
        actor,
      );

      expect(mockLoyalty.quoteRedemption).not.toHaveBeenCalled();
    });

    it('does not quote redemption when loyaltyPoints is zero/absent', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1' },
        actor,
      );

      expect(mockLoyalty.quoteRedemption).not.toHaveBeenCalled();
    });

    it('quotes redemption and folds it into the discount step as a flat discount', async () => {
      mockLoyalty.quoteRedemption.mockResolvedValueOnce({
        discountMinor: 50_000, // ₦500
      });

      await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1', loyaltyPoints: 50 },
        actor,
      );

      expect(mockLoyalty.quoteRedemption).toHaveBeenCalledWith(
        COMPANY,
        'customer-1',
        50,
      );
      expect(mockManualOrders.applyDiscount).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        { type: 'flat', value: 500 },
        actor,
      );
    });

    it('combines loyalty discount with explicit discounts into one applyDiscount call', async () => {
      mockLoyalty.quoteRedemption.mockResolvedValueOnce({
        discountMinor: 20_000, // ₦200
      });

      await service.checkout(
        COMPANY,
        {
          ...baseDto,
          customerId: 'customer-1',
          loyaltyPoints: 20,
          discounts: [{ label: 'Manager discount', amount: 300 }],
        },
        actor,
      );

      expect(mockManualOrders.applyDiscount).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        { type: 'flat', value: 500 }, // 300 + 200
        actor,
      );
    });

    it('does not call applyDiscount when there are no discounts and no loyalty redemption', async () => {
      await service.checkout(COMPANY, baseDto, actor);

      expect(mockManualOrders.applyDiscount).not.toHaveBeenCalled();
    });

    it('burns loyalty points only after payment succeeds (stock_first)', async () => {
      mockLoyalty.quoteRedemption.mockResolvedValueOnce({
        discountMinor: 10_000,
      });

      await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1', loyaltyPoints: 10 },
        actor,
      );

      expect(mockLoyalty.burnPointsForOrder).toHaveBeenCalledWith(
        COMPANY,
        'customer-1',
        ORDER_ID,
        10,
        {
          discountMinor: 10_000,
          currency: 'NGN',
          by: { userId: actor.id },
        },
      );
    });

    it('never burns loyalty points on payment_first, since payment has not happened yet', async () => {
      mockLoyalty.quoteRedemption.mockResolvedValueOnce({
        discountMinor: 10_000,
      });

      await service.checkout(
        COMPANY,
        {
          ...baseDto,
          customerId: 'customer-1',
          loyaltyPoints: 10,
          fulfillmentModel: 'payment_first',
        },
        actor,
      );

      expect(mockLoyalty.burnPointsForOrder).not.toHaveBeenCalled();
    });
  });

  // ── Shipping fee ──────────────────────────────────────────────────────────────

  describe('checkout — shipping fee', () => {
    it('does not call updateShippingFee when shippingFee is absent or zero', async () => {
      await service.checkout(COMPANY, { ...baseDto, shippingFee: 0 }, actor);

      expect(mockOrdersService.updateShippingFee).not.toHaveBeenCalled();
    });

    it('applies shipping fee after discounts are applied', async () => {
      const callOrder: string[] = [];
      mockManualOrders.applyDiscount.mockImplementationOnce(async () => {
        callOrder.push('discount');
      });
      mockOrdersService.updateShippingFee.mockImplementationOnce(async () => {
        callOrder.push('shipping');
      });

      await service.checkout(
        COMPANY,
        {
          ...baseDto,
          discounts: [{ label: 'Promo', amount: 100 }],
          shippingFee: 1500,
        },
        actor,
      );

      expect(mockOrdersService.updateShippingFee).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        1500,
        actor,
      );
      expect(callOrder).toEqual(['discount', 'shipping']);
    });
  });

  // ── Invoice sync failure ──────────────────────────────────────────────────────

  describe('checkout — invoice sync failure', () => {
    it('throws BadRequestException when syncInvoiceAfterItems returns nothing', async () => {
      mockManualOrders.syncInvoiceAfterItems.mockResolvedValue(null);

      await expect(service.checkout(COMPANY, baseDto, actor)).rejects.toThrow(
        new BadRequestException('Failed to create invoice for POS order'),
      );
    });
  });

  // ── Items and custom items ────────────────────────────────────────────────────

  describe('checkout — items', () => {
    it('adds every variant item via manualOrders.addItem', async () => {
      await service.checkout(
        COMPANY,
        {
          ...baseDto,
          items: [
            { variantId: 'v1', quantity: 1, unitPrice: 1000 },
            { variantId: 'v2', quantity: 3, unitPrice: null },
          ],
        },
        actor,
      );

      expect(mockManualOrders.addItem).toHaveBeenCalledTimes(2);
      expect(mockManualOrders.addItem).toHaveBeenNthCalledWith(
        1,
        COMPANY,
        expect.objectContaining({
          orderId: ORDER_ID,
          variantId: 'v1',
          quantity: 1,
          unitPrice: 1000,
        }),
        false,
        actor,
      );
      expect(mockManualOrders.addItem).toHaveBeenNthCalledWith(
        2,
        COMPANY,
        expect.objectContaining({
          orderId: ORDER_ID,
          variantId: 'v2',
          quantity: 3,
          unitPrice: undefined,
        }),
        false,
        actor,
      );
    });

    it('adds every custom item via manualOrders.addCustomItem', async () => {
      await service.checkout(
        COMPANY,
        {
          ...baseDto,
          customItems: [
            { name: 'Gift wrap', quantity: 1, unitPrice: 500, note: 'red' },
          ],
        },
        actor,
      );

      expect(mockManualOrders.addCustomItem).toHaveBeenCalledWith(
        COMPANY,
        expect.objectContaining({
          orderId: ORDER_ID,
          storeId: STORE,
          name: 'Gift wrap',
          unitPrice: 500,
          quantity: 1,
          note: 'red',
        }),
        actor,
      );
    });
  });

  // ── Payment method mapping ────────────────────────────────────────────────────

  describe('checkout — store credit', () => {
    it('pays part from store credit first, then the rest by the chosen method', async () => {
      // Total is ₦5,000 (mockIssuedInvoice).
      const result: any = await service.checkout(
        COMPANY,
        {
          ...baseDto,
          customerId: 'customer-1',
          storeCreditAmount: 1500,
          paymentMethod: 'cash',
        },
        actor,
      );

      const calls = mockPaymentService.recordInvoicePayment.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).toEqual(
        expect.objectContaining({ method: 'store_credit', amount: 1500 }),
      );
      expect(calls[1][0]).toEqual(
        expect.objectContaining({ method: 'cash', amount: 3500 }),
      );
      expect(result.storeCreditMajor).toBe(1500);
      expect(mockStock.fulfillOrderReservationsInTx).toHaveBeenCalled();
    });

    it('pays it all from store credit when the credit covers it, capped at the total', async () => {
      const result: any = await service.checkout(
        COMPANY,
        { ...baseDto, customerId: 'customer-1', storeCreditAmount: 9000 },
        actor,
      );

      const calls = mockPaymentService.recordInvoicePayment.mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toEqual(
        expect.objectContaining({ method: 'store_credit', amount: 5000 }),
      );
      expect(result.storeCreditMajor).toBe(5000);
    });

    it('needs a customer, and takes nothing without one', async () => {
      await expect(
        service.checkout(
          COMPANY,
          { ...baseDto, storeCreditAmount: 1000 },
          actor,
        ),
      ).rejects.toThrow(/Pick the customer/);
      expect(mockPaymentService.recordInvoicePayment).not.toHaveBeenCalled();
    });

    it('payment_first: store credit and a deposit together, never more than the total', async () => {
      const result: any = await service.checkout(
        COMPANY,
        {
          ...baseDto,
          customerId: 'customer-1',
          fulfillmentModel: 'payment_first',
          storeCreditAmount: 1000,
          amountPaid: 2000,
        },
        actor,
      );
      const calls = mockPaymentService.recordInvoicePayment.mock.calls;
      expect(calls.map((c) => [c[0].method, c[0].amount])).toEqual([
        ['store_credit', 1000],
        ['cash', 2000],
      ]);
      expect(result.amountPaidMajor).toBe(3000);
      expect(result.balanceMajor).toBe(2000);

      await expect(
        service.checkout(
          COMPANY,
          {
            ...baseDto,
            customerId: 'customer-1',
            fulfillmentModel: 'payment_first',
            storeCreditAmount: 3000,
            amountPaid: 3000,
          },
          actor,
        ),
      ).rejects.toThrow(/more than the order total/);
    });
  });

  describe('checkout — payment method', () => {
    it('maps pos_machine to "pos" when recording payment', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, paymentMethod: 'pos_machine' },
        actor,
      );

      expect(mockPaymentService.recordInvoicePayment).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'pos' }),
        COMPANY,
        actor.id,
      );
    });

    it('passes cash and bank_transfer through unchanged', async () => {
      await service.checkout(
        COMPANY,
        { ...baseDto, paymentMethod: 'bank_transfer' },
        actor,
      );

      expect(mockPaymentService.recordInvoicePayment).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'bank_transfer' }),
        COMPANY,
        actor.id,
      );
    });

    it.each([
      ['cash', 'via cash'],
      ['pos_machine', 'via POS machine'],
      ['bank_transfer', 'via bank transfer'],
    ] as const)(
      'names %s in plain words in the sale notification',
      async (paymentMethod, wording) => {
        await service.checkout(COMPANY, { ...baseDto, paymentMethod }, actor);

        expect(mockNotifications.create).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'POS Sale complete',
            body: expect.stringContaining(wording),
          }),
        );
      },
    );
  });

  // ── Invoicing plugin off ──────────────────────────────────────────────────────

  describe('checkout — invoicing plugin off', () => {
    beforeEach(() => {
      mockManualOrders.isInvoicingEnabled.mockResolvedValue(false);
      // The order-total read after recalculateTotalsWithTax
      mockDb.execute.mockResolvedValueOnce([{ totalMinor: 500_000 }]);
    });

    it('creates no invoice and records the payment against the order', async () => {
      const result = await service.checkout(COMPANY, baseDto, actor);

      expect(mockManualOrders.syncInvoiceAfterItems).not.toHaveBeenCalled();
      expect(mockInvoiceService.issueInvoice).not.toHaveBeenCalled();
      expect(mockPaymentService.recordInvoicePayment).not.toHaveBeenCalled();
      expect(mockPaymentService.recordOrderPayment).toHaveBeenCalledWith(
        {
          orderId: ORDER_ID,
          amount: 5000,
          currency: 'NGN',
          method: 'cash',
          reference: null,
        },
        COMPANY,
        actor.id,
        { skipNotification: true },
      );

      expect(result.invoiceId).toBeNull();
      expect(result.paymentId).toBe('payment-2');
      expect(result.receiptId).toBe('receipt-2');
      expect(result.receiptNumber).toBe('RCT-LAG-000001');
      expect(result.totalMinor).toBe(500_000);
    });

    it('recalculates order totals without tax when applyVat is false', async () => {
      await service.checkout(COMPANY, baseDto, actor);

      expect(mockManualOrders.recalculateTotalsWithTax).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        null,
      );
    });

    it('applies the store tax to the order itself when applyVat is true', async () => {
      mockDb.execute.mockReset();
      mockDb.execute
        .mockResolvedValueOnce([storeTax]) // getApplicablePosTax
        .mockResolvedValueOnce([{ totalMinor: 537_500 }]); // order total

      const result = await service.checkout(
        COMPANY,
        { ...baseDto, applyVat: true },
        actor,
      );

      expect(mockManualOrders.recalculateTotalsWithTax).toHaveBeenCalledWith(
        COMPANY,
        ORDER_ID,
        expect.objectContaining({ rateBps: 750, isInclusive: true }),
      );
      expect(result.totalMinor).toBe(537_500);
    });

    it('still reserves and fulfils stock', async () => {
      await service.checkout(COMPANY, baseDto, actor);

      expect(mockStock.reserveForOrderInTx).toHaveBeenCalled();
      expect(mockStock.fulfillOrderReservationsInTx).toHaveBeenCalled();
    });

    it('treats a payment_first request as a stock_first sale, since there is no invoice to send it to', async () => {
      const result = await service.checkout(
        COMPANY,
        { ...baseDto, fulfillmentModel: 'payment_first' },
        actor,
      );

      expect(mockPaymentService.recordOrderPayment).toHaveBeenCalled();
      expect(result.fulfillmentModel).toBe('stock_first');
    });
  });

  // ── checkout: offline-sync idempotency ──────────────────────────────────────
  // Only ever set by the mobile till's offline queue — see
  // docs/pos-gaps/offline-mode.md. A live checkout never sends this and
  // every test above (baseDto has no idempotencyKey) is unaffected.

  describe('checkout — idempotency (offline sync)', () => {
    const IDEMPOTENCY_KEY = '11111111-1111-1111-1111-111111111111';
    const dtoWithKey = { ...baseDto, idempotencyKey: IDEMPOTENCY_KEY };

    it('creates a fresh order and stamps the key when none exists yet', async () => {
      // findByIdempotencyKey's first lookup (orders) finds nothing —
      // mockDb.execute's default resolved value ([]) covers that.
      const result = await service.checkout(COMPANY, dtoWithKey, actor);

      expect(mockManualOrders.createManualOrder).toHaveBeenCalled();
      // The stamping UPDATE runs against mockDb directly (not inside a
      // tx) — same call shape as the existing customerId-linking UPDATE
      // a few lines above it in the source.
      expect(mockDb.update).toHaveBeenCalledWith(expect.anything());
      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: IDEMPOTENCY_KEY }),
      );
      expect(result.orderId).toBe(ORDER_ID);
    });

    it('returns the existing order instead of creating a duplicate when the key already matches one', async () => {
      mockDb.execute.mockReset();
      mockDb.execute
        .mockResolvedValueOnce([
          {
            id: ORDER_ID,
            orderNumber: ORDER_NUMBER,
            currency: 'NGN',
            totalMinor: 500_000,
            fulfillmentModel: 'stock_first',
          },
        ]) // orders lookup — found
        .mockResolvedValueOnce([{ id: 'invoice-1' }]) // invoices lookup
        .mockResolvedValueOnce([{ id: 'payment-1' }]) // payments lookup
        .mockResolvedValueOnce([
          { id: 'receipt-1', receiptNumber: 'RCT-0001' },
        ]); // receipts lookup

      const result = await service.checkout(COMPANY, dtoWithKey, actor);

      expect(mockManualOrders.createManualOrder).not.toHaveBeenCalled();
      expect(result).toEqual({
        orderId: ORDER_ID,
        orderNumber: ORDER_NUMBER,
        invoiceId: 'invoice-1',
        paymentId: 'payment-1',
        receiptId: 'receipt-1',
        receiptNumber: 'RCT-0001',
        totalMinor: 500_000,
        totalMajor: 5000,
        currency: 'NGN',
        fulfillmentModel: 'stock_first',
      });
    });

    it('reconstructs a payment_first result with null payment/receipt fields when the matched order has no payment yet', async () => {
      mockDb.execute.mockReset();
      mockDb.execute
        .mockResolvedValueOnce([
          {
            id: ORDER_ID,
            orderNumber: ORDER_NUMBER,
            currency: 'NGN',
            totalMinor: 500_000,
            fulfillmentModel: 'payment_first',
          },
        ]) // orders lookup — found
        .mockResolvedValueOnce([{ id: 'invoice-1' }]) // invoices lookup
        .mockResolvedValueOnce([]); // payments lookup — none yet

      const result = await service.checkout(COMPANY, dtoWithKey, actor);

      expect(result.paymentId).toBeNull();
      expect(result.receiptId).toBeNull();
      expect(result.receiptNumber).toBeNull();
      expect(result.fulfillmentModel).toBe('payment_first');
    });
  });

  // ── checkout: offline-sync stock oversell ───────────────────────────────────

  describe('checkout — offline sync forces an oversold reservation through', () => {
    const IDEMPOTENCY_KEY = '22222222-2222-2222-2222-222222222222';
    const dtoWithKey = { ...baseDto, idempotencyKey: IDEMPOTENCY_KEY };

    it('does not force anything and behaves normally for a live (online) sale when stock is short', async () => {
      mockStock.reserveForOrderInTx.mockRejectedValueOnce(
        new BadRequestException('Insufficient sellable stock to reserve.'),
      );

      await expect(service.checkout(COMPANY, baseDto, actor)).rejects.toThrow(
        'Insufficient sellable stock to reserve.',
      );

      // No idempotencyKey → no forced fallback attempted, no oversold
      // notification — this is just an ordinary failed checkout, and
      // deleteAbortedOrder should have run.
      expect(mockNotifications.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'stock_oversold' }),
      );
    });

    it('forces the sale through and flags it when an offline-synced sale hits insufficient stock', async () => {
      mockStock.reserveForOrderInTx.mockRejectedValueOnce(
        new BadRequestException('Insufficient sellable stock to reserve.'),
      );

      // forceReserveAndFulfillInTx's own "before" read, inside its own
      // db.transaction(tx) call — mockTx.execute drives it, not mockDb.
      mockTx.execute.mockResolvedValueOnce([{ available: 1 }]); // before-read for the one item (qty 2, so 1 - 2 < 0 → oversold)

      const result = await service.checkout(COMPANY, dtoWithKey, actor);

      expect(result.orderId).toBe(ORDER_ID);
      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'stock_oversold',
          data: expect.objectContaining({
            orderId: ORDER_ID,
            items: [{ variantId: 'variant-1', quantity: 2 }],
          }),
        }),
      );
    });

    it('does not flag an item that was not actually oversold', async () => {
      mockStock.reserveForOrderInTx.mockRejectedValueOnce(
        new BadRequestException('Insufficient sellable stock to reserve.'),
      );

      // Plenty of stock — the guarded path's rejection here is standing
      // in for some other transient failure, but the forced fallback's
      // own before-read shows enough stock, so nothing should be
      // reported as oversold.
      mockTx.execute.mockResolvedValueOnce([{ available: 10 }]);

      await service.checkout(COMPANY, dtoWithKey, actor);

      expect(mockNotifications.create).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'stock_oversold' }),
      );
    });
  });
});
