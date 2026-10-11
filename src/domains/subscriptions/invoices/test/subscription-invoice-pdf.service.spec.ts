import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SubscriptionInvoicePdfService } from '../subscription-invoice-pdf.service';

const invoiceRow = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  type: 'subscription',
  status: 'paid',
  amountNGN: 0,
  reference: null,
  appleTransactionId: null,
  googleOrderId: null,
  number: null,
  paidAt: new Date('2026-10-02T21:29:32Z'),
  periodStart: null,
  periodEnd: null,
  dueAt: null,
  createdAt: new Date('2026-10-02T21:51:06Z'),
  subscriptionId: null,
  topupRequestId: null,
  companyName: 'Shop',
  legalName: null,
  billingEmail: null,
  ...over,
});

describe('SubscriptionInvoicePdfService.render — store-billed payments', () => {
  let rows: unknown[];
  let service: SubscriptionInvoicePdfService;

  beforeEach(() => {
    rows = [];
    const drizzle: any = {
      select: jest.fn(() => drizzle),
      from: jest.fn(() => drizzle),
      leftJoin: jest.fn(() => drizzle),
      where: jest.fn(() => drizzle),
      limit: jest.fn(() => Promise.resolve(rows)),
    };
    service = new SubscriptionInvoicePdfService(
      drizzle,
      { get: jest.fn() } as any,
      { linesFor: jest.fn() } as any,
    );
  });

  it('refuses an App Store payment, since Apple issues that receipt', async () => {
    rows = [invoiceRow({ appleTransactionId: '720002777033899' })];

    const attempt = service.render('company-1', 'inv-1');
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow('made through Apple');
  });

  it('refuses a Google Play payment, since Google issues that receipt', async () => {
    rows = [invoiceRow({ googleOrderId: 'GPA.1234-5678-9012-34567' })];

    await expect(service.render('company-1', 'inv-1')).rejects.toThrow(
      'made through Google',
    );
  });

  it('still reports an unknown invoice as not found', async () => {
    await expect(service.render('company-1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
