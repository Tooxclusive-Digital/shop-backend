import { BadRequestException } from '@nestjs/common';
import { QuoteSendService } from '../quote-send.service';

// A drizzle chain whose execute() answers from a queue, in call order.
function dbAnswering(answers: unknown[][]) {
  const db: any = {};
  for (const m of [
    'select',
    'from',
    'where',
    'orderBy',
    'limit',
    'update',
    'set',
  ]) {
    db[m] = jest.fn(() => db);
  }
  db.execute = jest.fn(async () => answers.shift() ?? []);
  return db;
}

const quote = (overrides: Record<string, any> = {}) => ({
  id: 'quote-1',
  storeId: 'store-1',
  quoteNumber: 'QT-000042',
  status: 'new',
  customerId: null,
  customerName: 'Ada Obi',
  customerEmail: 'ada@example.com',
  currency: 'NGN',
  // Quote amounts are plain naira despite the column name.
  totalMinor: 2400000,
  expiresAt: null,
  ...overrides,
});

const store = { name: 'Ivory Lane', storeEmail: 'sales@ivorylane.test' };
const actor = { id: 'user-1', email: 'owner@ivorylane.test' } as any;

function service(answers: unknown[][]) {
  const db = dbAnswering(answers);
  const calls: string[] = [];
  const email = {
    sendQuoteToCustomer: jest.fn(async () => {
      calls.push('email');
    }),
  };
  const events = {
    emit: jest.fn(() => {
      calls.push('event');
    }),
  };
  const svc = new QuoteSendService(
    db,
    { bumpCompanyVersion: jest.fn() } as any,
    { logAction: jest.fn() } as any,
    {
      generateAndUploadPdf: jest.fn(async () => ({
        pdfUrl: 'https://cdn.test/quote.pdf',
        fileName: 'QT-000042.pdf',
      })),
    } as any,
    email as any,
    events as any,
  );
  return { svc, db, email, events, calls };
}

describe('QuoteSendService.sendToCustomer', () => {
  it('emails the quote to its Bill To address, then records it as sent', async () => {
    const { svc, db, email, events, calls } = service([
      [quote()],
      [{ items: 2 }],
      [store],
    ]);

    const result = await svc.sendToCustomer(
      'company-1',
      'quote-1',
      { message: 'As discussed on the phone.' },
      actor,
    );

    expect(email.sendQuoteToCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: 'ada@example.com',
        replyTo: 'sales@ivorylane.test',
        storeName: 'Ivory Lane',
        quoteNumber: 'QT-000042',
        customerName: 'Ada Obi',
        total: '₦2,400,000.00',
        message: 'As discussed on the phone.',
        pdfUrl: 'https://cdn.test/quote.pdf',
      }),
    );
    expect(db.set).toHaveBeenCalledWith(
      expect.objectContaining({ sentAt: expect.any(Date) }),
    );
    expect(events.emit).toHaveBeenCalledWith('quote.sent', {
      companyId: 'company-1',
      storeId: 'store-1',
      quoteId: 'quote-1',
      channel: 'email',
    });
    expect(calls).toEqual(['email', 'event']);
    expect(result.toEmail).toBe('ada@example.com');
  });

  it('sends to a different address when one is given', async () => {
    const { svc, email } = service([[quote()], [{ items: 1 }], [store]]);

    await svc.sendToCustomer(
      'company-1',
      'quote-1',
      { toEmail: ' gm@hotel.test ' },
      actor,
    );

    expect(email.sendQuoteToCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ toEmail: 'gm@hotel.test' }),
    );
  });

  it('replies go to the sender when the store has no email', async () => {
    const { svc, email } = service([
      [quote()],
      [{ items: 1 }],
      [{ name: 'Ivory Lane', storeEmail: null }],
    ]);

    await svc.sendToCustomer('company-1', 'quote-1', {}, actor);

    expect(email.sendQuoteToCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ replyTo: 'owner@ivorylane.test' }),
    );
  });

  it('refuses a quote with no items', async () => {
    const { svc, email, events } = service([[quote()], [{ items: 0 }]]);

    await expect(
      svc.sendToCustomer('company-1', 'quote-1', {}, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(email.sendQuoteToCustomer).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('refuses when there is no address to send to', async () => {
    const { svc, email } = service([
      [quote({ customerEmail: '' })],
      [{ items: 1 }],
    ]);

    await expect(
      svc.sendToCustomer('company-1', 'quote-1', {}, actor),
    ).rejects.toThrow('no email address');
    expect(email.sendQuoteToCustomer).not.toHaveBeenCalled();
  });

  it('refuses an archived quote', async () => {
    const { svc } = service([[quote({ status: 'archived' })]]);

    await expect(
      svc.sendToCustomer('company-1', 'quote-1', {}, actor),
    ).rejects.toThrow('archived');
  });

  it('records nothing when the email fails', async () => {
    const { svc, db, email, events } = service([
      [quote()],
      [{ items: 1 }],
      [store],
    ]);
    email.sendQuoteToCustomer.mockRejectedValueOnce(new Error('Resend down'));

    await expect(
      svc.sendToCustomer('company-1', 'quote-1', {}, actor),
    ).rejects.toThrow('Resend down');
    expect(db.set).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });
});
