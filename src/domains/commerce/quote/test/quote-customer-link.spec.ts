import { BadRequestException } from '@nestjs/common';
import { QuoteService } from '../quote.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const proto = QuoteService.prototype as any;

// A drizzle chain whose execute() answers from a queue, in call order.
function dbAnswering(answers: unknown[][]) {
  const db: any = {};
  for (const m of [
    'select',
    'from',
    'where',
    'limit',
    'update',
    'set',
    'returning',
  ]) {
    db[m] = jest.fn(() => db);
  }
  db.execute = jest.fn(async () => answers.shift() ?? []);
  return db;
}

const quote = (overrides: Record<string, any> = {}) => ({
  id: 'quote-1',
  companyId: 'company-1',
  storeId: 'store-1',
  status: 'new',
  customerId: null,
  customerName: 'Walk-in enquiry',
  customerEmail: 'enquiry@example.com',
  customerNote: null,
  paymentTerms: null,
  meta: null,
  archivedAt: null,
  ...overrides,
});

const customer = {
  id: 'customer-1',
  displayName: 'Ada Obi',
  firstName: 'Ada',
  lastName: 'Obi',
  billingEmail: 'ada@obi.ng',
};

// update() on a stand-in, so only the database and the quote lookup are wired.
function serviceWith(existing: ReturnType<typeof quote>, answers: unknown[][]) {
  const db = dbAnswering(answers);
  const self = {
    db,
    findQuoteByIdOrThrow: jest.fn().mockResolvedValue(existing),
    findLinkableCustomer: proto.findLinkableCustomer,
    bumpCompany: jest.fn(),
    auditService: { logAction: jest.fn() },
  };
  const update = (dto: Record<string, any>) =>
    proto.update.call(self, 'company-1', 'quote-1', dto);
  return { db, update };
}

describe('QuoteService.update: linking a customer from the customer list', () => {
  it('links the customer and brings their name and email onto the quote', async () => {
    const { db, update } = serviceWith(quote(), [
      [customer], // the customer, from this store
      [{ ...quote(), customerId: 'customer-1' }], // the updated quote
    ]);

    await update({ customerId: 'customer-1' });

    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'customer-1',
        customerName: 'Ada Obi',
        customerEmail: 'ada@obi.ng',
      }),
    );
  });

  it('keeps the name and email the admin sent with the customer', async () => {
    const { db, update } = serviceWith(quote(), [[customer], [quote()]]);

    await update({
      customerId: 'customer-1',
      customerName: 'Ada (Lagos office)',
      customerEmail: 'orders@obi.ng',
    });

    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({
        customerName: 'Ada (Lagos office)',
        customerEmail: 'orders@obi.ng',
      }),
    );
  });

  it("keeps the quote's email when the customer has none", async () => {
    const { db, update } = serviceWith(quote(), [
      [{ ...customer, billingEmail: null }],
      [quote()],
    ]);

    await update({ customerId: 'customer-1' });

    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({ customerEmail: 'enquiry@example.com' }),
    );
  });

  it('refuses a customer from another store or company', async () => {
    const { db, update } = serviceWith(quote(), [[]]);

    await expect(update({ customerId: 'customer-elsewhere' })).rejects.toThrow(
      "That customer isn't in this store.",
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it('unlinks the customer and leaves the name and email as they were', async () => {
    const { db, update } = serviceWith(
      quote({ customerId: 'customer-1', customerName: 'Ada Obi' }),
      [[quote()]],
    );

    await update({ customerId: null });

    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: null, customerName: 'Ada Obi' }),
    );
  });

  it("won't change the customer on a converted quote", async () => {
    const { db, update } = serviceWith(quote({ status: 'converted' }), []);

    await expect(update({ customerId: 'customer-1' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it('leaves the customer alone when the update is about something else', async () => {
    const { db, update } = serviceWith(quote({ customerId: 'customer-1' }), [
      [quote()],
    ]);

    await update({ paymentTerms: '50% deposit' });

    // No customer lookup: the only query is the update itself.
    expect(db.select).not.toHaveBeenCalled();
    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'customer-1' }),
    );
  });
});
