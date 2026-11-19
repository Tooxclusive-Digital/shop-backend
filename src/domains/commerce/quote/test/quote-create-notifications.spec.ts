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

// create() on a stand-in: the transaction hands back the new quote, and the
// store lookup for the email answers with the store.
function serviceFor() {
  const db: any = {};
  for (const m of ['select', 'from', 'where']) db[m] = jest.fn(() => db);
  db.limit = jest.fn(async () => [{ storeEmail: null, name: 'Ivory Lane' }]);
  db.transaction = jest.fn(async () => created);

  const self = {
    db,
    getStoreCurrency: jest.fn().mockResolvedValue('NGN'),
    workingLocationOf: jest.fn().mockResolvedValue(null),
    bumpCompany: jest.fn(),
    auditService: { logAction: jest.fn() },
    notificationPrefs: {
      storeEmailRecipients: jest.fn().mockResolvedValue(['team@ivory.ng']),
    },
    quoteNotification: { sendQuoteNotification: jest.fn() },
    notifications: { create: jest.fn().mockResolvedValue(undefined) },
  };
  const create = (user?: { id: string }) =>
    proto.create.call(
      self,
      'company-1',
      {
        storeId: 'store-1',
        customerEmail: 'ada@obi.ng',
        customerName: 'Ada Obi',
        items: [{ variantId: 'variant-1', name: 'Sofa', quantity: 1 }],
        ...(user ? { meta: { isAdmin: true } } : {}),
      },
      user,
      user ? '127.0.0.1' : undefined,
    );
  return { self, create };
}

describe('QuoteService.create: who hears about a new quote', () => {
  it("emails and alerts the team about a shopper's storefront request", async () => {
    const { self, create } = serviceFor();

    await create();

    expect(self.quoteNotification.sendQuoteNotification).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['team@ivory.ng'], quoteId: 'quote-1' }),
    );
    expect(self.notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'new_quote', storeId: 'store-1' }),
    );
  });

  it('sends nothing when staff make the quote themselves', async () => {
    const { self, create } = serviceFor();

    await create({ id: 'user-1' });

    expect(self.quoteNotification.sendQuoteNotification).not.toHaveBeenCalled();
    expect(self.notifications.create).not.toHaveBeenCalled();
    expect(self.auditService.logAction).toHaveBeenCalled();
  });
});
