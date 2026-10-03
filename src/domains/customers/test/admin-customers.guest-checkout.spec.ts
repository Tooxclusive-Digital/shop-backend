import { BadRequestException } from '@nestjs/common';
import { AdminCustomersService } from '../admin-customers.service';
import { normalizeGuestPhone } from '../guest-phone';

describe('normalizeGuestPhone', () => {
  it.each([
    ['08031234567'],
    ['0803 123 4567'],
    ['+2348031234567'],
    ['+234 803 123 4567'],
  ])('stores %s as E.164 and matches every way it is written', (raw) => {
    expect(normalizeGuestPhone(raw)).toEqual({
      e164: '+2348031234567',
      matchDigits: ['2348031234567', '08031234567', '8031234567'],
    });
  });
});

describe('AdminCustomersService.findOrCreateForGuestCheckout', () => {
  let found: unknown[][];
  let inserted: unknown[];
  let tx: any;
  let service: AdminCustomersService;

  beforeEach(() => {
    found = [];
    inserted = [];
    // Lookups resolve from `found`, the insert from `inserted`, each in call order.
    tx = {
      select: jest.fn(() => tx),
      from: jest.fn(() => tx),
      where: jest.fn(() => tx),
      orderBy: jest.fn(() => tx),
      limit: jest.fn(() => tx),
      execute: jest.fn(() => Promise.resolve(found.shift() ?? [])),
      insert: jest.fn(() => tx),
      values: jest.fn(() => tx),
      onConflictDoNothing: jest.fn(() => tx),
      returning: jest.fn(() => ({
        execute: () => Promise.resolve(inserted.shift() ?? []),
      })),
    };

    service = new AdminCustomersService(
      tx,
      { bumpCompanyVersion: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  const guest = (over: Record<string, unknown> = {}) => ({
    name: 'Ada Lovelace Okafor',
    phone: '0803 123 4567',
    email: null as string | null,
    ...over,
  });

  it('returns the store customer with that phone, without creating one', async () => {
    found = [[{ id: 'cust-pos' }]];

    await expect(
      service.findOrCreateForGuestCheckout(tx, 'co-1', 'store-1', guest()),
    ).resolves.toEqual({ id: 'cust-pos', created: false });
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('falls back to the email when no customer has the phone', async () => {
    found = [[], [{ id: 'cust-email' }]];

    await expect(
      service.findOrCreateForGuestCheckout(
        tx,
        'co-1',
        'store-1',
        guest({ email: 'Ada@Example.com' }),
      ),
    ).resolves.toEqual({ id: 'cust-email', created: false });
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('creates a plain customer with no login and no marketing consent', async () => {
    found = [[], []];
    inserted = [[{ id: 'cust-new' }]];

    await expect(
      service.findOrCreateForGuestCheckout(
        tx,
        'co-1',
        'store-1',
        guest({ email: 'Ada@Example.com' }),
      ),
    ).resolves.toEqual({ id: 'cust-new', created: true });

    expect(tx.values).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'co-1',
        storeId: 'store-1',
        displayName: 'Ada Lovelace Okafor',
        firstName: 'Ada',
        lastName: 'Lovelace Okafor',
        phone: '+2348031234567',
        billingEmail: 'ada@example.com',
        marketingOptIn: false,
      }),
    );
  });

  it('skips the email lookup when there is no email', async () => {
    found = [[]];
    inserted = [[{ id: 'cust-new' }]];

    await expect(
      service.findOrCreateForGuestCheckout(tx, 'co-1', 'store-1', guest()),
    ).resolves.toEqual({ id: 'cust-new', created: true });
    expect(tx.select).toHaveBeenCalledTimes(1);
  });

  it('returns the row that won the email race instead of failing checkout', async () => {
    found = [[], [], [{ id: 'cust-raced' }]];
    inserted = [[]];

    await expect(
      service.findOrCreateForGuestCheckout(
        tx,
        'co-1',
        'store-1',
        guest({ email: 'ada@example.com' }),
      ),
    ).resolves.toEqual({ id: 'cust-raced', created: false });
  });

  it('fails clearly if the insert is refused with no email to recover by', async () => {
    found = [[]];
    inserted = [[]];

    await expect(
      service.findOrCreateForGuestCheckout(tx, 'co-1', 'store-1', guest()),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
