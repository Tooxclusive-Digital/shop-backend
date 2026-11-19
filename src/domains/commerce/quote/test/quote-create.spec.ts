import { BadRequestException } from '@nestjs/common';
import { QuoteService } from '../quote.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const proto = QuoteService.prototype as any;

const created = {
  id: 'quote-1',
  companyId: 'company-1',
  storeId: 'store-1',
  quoteNumber: 'QT-000031',
  customerName: 'Ada Obi',
  customerEmail: 'ada@obi.ng',
  customerNote: null,
};

type Item = Record<string, unknown>;

// create() on a stand-in. The transaction runs against a chain that
// records what each insert was given; the store lookup for the email
// answers with the store.
function serviceFor() {
  const inserted: unknown[] = [];
  const tx: any = {};
  for (const m of ['insert', 'returning']) tx[m] = jest.fn(() => tx);
  tx.values = jest.fn((v: unknown) => {
    inserted.push(v);
    return tx;
  });
  tx.execute = jest.fn(async () => [created]);

  const db: any = {};
  for (const m of ['select', 'from', 'where']) db[m] = jest.fn(() => db);
  db.limit = jest.fn(async () => [{ storeEmail: null, name: 'Ivory Lane' }]);
  db.transaction = jest.fn(async (run: (t: unknown) => unknown) => run(tx));

  const self = {
    db,
    getStoreCurrency: jest.fn().mockResolvedValue('NGN'),
    workingLocationOf: jest.fn().mockResolvedValue(null),
    getNextQuoteNumberTx: jest.fn().mockResolvedValue('QT-000031'),
    recalcQuoteTotalsTx: jest.fn(),
    bumpCompany: jest.fn(),
    auditService: { logAction: jest.fn() },
    notificationPrefs: {
      storeEmailRecipients: jest.fn().mockResolvedValue(['team@ivory.ng']),
    },
    quoteNotification: { sendQuoteNotification: jest.fn() },
    notifications: { create: jest.fn().mockResolvedValue(undefined) },
  };

  const create = (items: Item[], user?: { id: string }) =>
    proto.create.call(
      self,
      'company-1',
      {
        storeId: 'store-1',
        customerEmail: 'ada@obi.ng',
        customerName: 'Ada Obi',
        items,
        ...(user ? { meta: { isAdmin: true } } : {}),
      },
      user,
      user ? '127.0.0.1' : undefined,
    );

  // The rows saved as the quote's lines: the second insert.
  const savedLines = () => inserted[1] as Item[];

  return { self, create, savedLines };
}

const staff = { id: 'user-1' };
const delivery = { name: 'Delivery to Abuja', quantity: 1, unitPrice: 15000 };

describe('QuoteService.create: who hears about a new quote', () => {
  it("emails and alerts the team about a shopper's storefront request", async () => {
    const { self, create } = serviceFor();

    await create([{ name: 'Sofa', quantity: 1 }]);

    expect(self.quoteNotification.sendQuoteNotification).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['team@ivory.ng'], quoteId: 'quote-1' }),
    );
    expect(self.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'new_quote', storeId: 'store-1' }),
    );
  });

  it('sends nothing when staff make the quote themselves', async () => {
    const { self, create } = serviceFor();

    await create([delivery], staff);

    expect(self.quoteNotification.sendQuoteNotification).not.toHaveBeenCalled();
    expect(self.notifications.create).not.toHaveBeenCalled();
    expect(self.auditService.logAction).toHaveBeenCalled();
  });
});

describe('QuoteService.create: custom items', () => {
  it('saves a custom item staff add with the price they gave it', async () => {
    const { create, savedLines } = serviceFor();

    await create([{ ...delivery, name: '  Delivery to Abuja ' }], staff);

    expect(savedLines()).toEqual([
      expect.objectContaining({
        productId: null,
        variantId: null,
        nameSnapshot: 'Delivery to Abuja',
        quantity: 1,
        unitPriceMinor: 15000,
      }),
    ]);
  });

  it("ignores a price on a shopper's request", async () => {
    const { create, savedLines } = serviceFor();

    await create([delivery]);

    expect(savedLines()).toEqual([
      expect.objectContaining({ unitPriceMinor: null }),
    ]);
  });

  it('refuses a price that is not a whole number', async () => {
    const { self, create } = serviceFor();

    await expect(
      create([{ ...delivery, unitPrice: 1500.5 }], staff),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(self.db.transaction).not.toHaveBeenCalled();
  });
});
