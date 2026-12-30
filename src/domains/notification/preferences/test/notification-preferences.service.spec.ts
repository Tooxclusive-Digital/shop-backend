/// <reference types="jest" />
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { NotificationPreferencesService } from '../notification-preferences.service';

const COMPANY_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const STORE_ID = 'bbbbbbbb-0000-4000-8000-000000000002';
const OWNER_A = 'cccccccc-0000-4000-8000-000000000003';
const OWNER_B = 'cccccccc-0000-4000-8000-000000000004';
const ACCOUNTANT = 'cccccccc-0000-4000-8000-000000000005';

/**
 * Each select() resolves to the next queued result, whatever the chain
 * (from/where/leftJoin/limit/orderBy) looks like in between.
 */
function makeDb(selectResults: unknown[][]) {
  const queue = [...selectResults];
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'leftJoin', 'limit', 'orderBy']) {
      c[m] = () => c;
    }
    c.execute = () => Promise.resolve(result);
    return c;
  };

  const insertReturning = jest.fn().mockResolvedValue([{ id: 'new-row' }]);
  const onConflictDoNothing = jest.fn(() => ({
    returning: () => ({ execute: insertReturning }),
  }));
  const onConflictDoUpdate = jest.fn(() => ({ execute: jest.fn() }));
  const values = jest.fn(() => ({ onConflictDoNothing, onConflictDoUpdate }));

  return {
    select: jest.fn(() => chain(queue.shift() ?? [])),
    insert: jest.fn(() => ({ values })),
    _values: values,
    _insertReturning: insertReturning,
    _onConflictDoUpdate: onConflictDoUpdate,
  };
}

describe('NotificationPreferencesService', () => {
  describe('getForUser', () => {
    it('defaults every category to on, and news email to the signup marketing consent', async () => {
      const db = makeDb([[{ allowMarketingEmails: false }], []]);
      const svc = new NotificationPreferencesService(db as never);

      const prefs = await svc.getForUser(OWNER_A);

      expect(prefs.map((p) => p.category)).toEqual([
        'orders',
        'dispatch',
        'deliveries',
        'bookings',
        'chats',
        'follow_ups',
        'billing',
        'news',
      ]);
      expect(prefs.find((p) => p.category === 'orders')).toMatchObject({
        email: true,
        push: true,
      });
      expect(prefs.find((p) => p.category === 'news')).toMatchObject({
        email: false,
        push: true,
      });
      // Chats never push, so there's no Push switch to show.
      expect(prefs.find((p) => p.category === 'chats')).toMatchObject({
        email: true,
        push: null,
      });
      // Nor do deliveries, until the app has a Deliveries screen.
      expect(prefs.find((p) => p.category === 'deliveries')).toMatchObject({
        email: true,
        push: null,
      });
      // Follow-ups never email, so there's no Email switch to show.
      expect(prefs.find((p) => p.category === 'follow_ups')).toMatchObject({
        email: null,
        push: true,
      });
    });

    it('leaves out categories the company does not use', async () => {
      const db = makeDb([[{ allowMarketingEmails: false }], []]);
      const svc = new NotificationPreferencesService(db as never);

      const prefs = await svc.getForUser(OWNER_A, { hide: ['follow_ups'] });

      expect(prefs.map((p) => p.category)).not.toContain('follow_ups');
      expect(prefs).toHaveLength(7);
    });

    it('uses a saved choice over the default', async () => {
      const db = makeDb([
        [{ allowMarketingEmails: true }],
        [{ category: 'dispatch', email: false, push: true }],
      ]);
      const svc = new NotificationPreferencesService(db as never);

      const prefs = await svc.getForUser(OWNER_A);

      expect(prefs.find((p) => p.category === 'dispatch')).toMatchObject({
        email: false,
        push: true,
      });
    });
  });

  describe('setForUser', () => {
    it('keeps the switch that was not changed', async () => {
      const db = makeDb([
        [{ allowMarketingEmails: true }],
        [{ category: 'orders', email: true, push: false }],
      ]);
      const svc = new NotificationPreferencesService(db as never);

      const result = await svc.setForUser(
        { id: OWNER_A, companyId: COMPANY_ID },
        'orders',
        { email: false },
      );

      expect(result).toMatchObject({ email: false, push: false });
      expect(db._values).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'orders',
          email: false,
          push: false,
        }),
      );
    });

    it('saves the phone switch of a category that never emails', async () => {
      const db = makeDb([[{ allowMarketingEmails: true }], []]);
      const svc = new NotificationPreferencesService(db as never);

      const result = await svc.setForUser(
        { id: OWNER_A, companyId: COMPANY_ID },
        'follow_ups',
        { push: false },
      );

      expect(result).toMatchObject({ email: null, push: false });
      expect(db._values).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'follow_ups', push: false }),
      );
    });
  });

  describe('filterEmailRecipients', () => {
    const recipients = [
      { userId: OWNER_A, isOwner: true, email: 'a@shop.ng' },
      { userId: OWNER_B, isOwner: true, email: 'b@shop.ng' },
      { userId: ACCOUNTANT, isOwner: false, email: 'acc@shop.ng' },
    ];

    it('drops the people who turned email off for the category', async () => {
      const db = makeDb([[{ userId: ACCOUNTANT }]]);
      const svc = new NotificationPreferencesService(db as never);

      const kept = await svc.filterEmailRecipients(recipients, 'dispatch');

      expect(kept.map((r) => r.userId)).toEqual([OWNER_A, OWNER_B]);
    });

    it('still sends billing to the first owner when every owner opted out', async () => {
      const db = makeDb([[{ userId: OWNER_A }, { userId: OWNER_B }]]);
      const svc = new NotificationPreferencesService(db as never);

      const kept = await svc.filterEmailRecipients(recipients, 'billing');

      expect(kept.map((r) => r.userId)).toEqual([OWNER_A, ACCOUNTANT]);
    });

    it('does not keep an owner back for any other category', async () => {
      const db = makeDb([
        [{ userId: OWNER_A }, { userId: OWNER_B }, { userId: ACCOUNTANT }],
      ]);
      const svc = new NotificationPreferencesService(db as never);

      const kept = await svc.filterEmailRecipients(recipients, 'dispatch');

      expect(kept).toEqual([]);
    });
  });

  describe('storeEmailRecipients', () => {
    it('sends to the store email plus the list, skipping opted-out and inactive members', async () => {
      const db = makeDb([
        [{ storeEmail: 'Orders@Shop.ng ' }],
        [
          {
            userId: OWNER_A,
            extraEmail: null,
            userEmail: 'a@shop.ng',
            userActive: true,
          },
          {
            userId: OWNER_B,
            extraEmail: null,
            userEmail: 'b@shop.ng',
            userActive: true,
          },
          {
            userId: ACCOUNTANT,
            extraEmail: null,
            userEmail: 'acc@shop.ng',
            userActive: false,
          },
          {
            userId: null,
            extraEmail: 'orders@shop.ng',
            userEmail: null,
            userActive: null,
          },
          {
            userId: null,
            extraEmail: 'warehouse@shop.ng',
            userEmail: null,
            userActive: null,
          },
        ],
        [{ userId: OWNER_B }],
      ]);
      const svc = new NotificationPreferencesService(db as never);

      const emails = await svc.storeEmailRecipients(STORE_ID, 'orders');

      expect(emails).toEqual([
        'orders@shop.ng',
        'a@shop.ng',
        'warehouse@shop.ng',
      ]);
    });

    it('ignores preferences when there is no category, as for contact messages', async () => {
      const db = makeDb([
        [{ storeEmail: 'orders@shop.ng' }],
        [
          {
            userId: OWNER_B,
            extraEmail: null,
            userEmail: 'b@shop.ng',
            userActive: true,
          },
        ],
      ]);
      const svc = new NotificationPreferencesService(db as never);

      const emails = await svc.storeEmailRecipients(STORE_ID, null);

      expect(emails).toEqual(['orders@shop.ng', 'b@shop.ng']);
      expect(db.select).toHaveBeenCalledTimes(2);
    });
  });

  describe('addStoreRecipient', () => {
    it('needs exactly one of a team member or an email', async () => {
      const db = makeDb([[{ id: STORE_ID }]]);
      const svc = new NotificationPreferencesService(db as never);

      await expect(
        svc.addStoreRecipient(COMPANY_ID, STORE_ID, {
          userId: OWNER_A,
          email: 'a@shop.ng',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses someone outside the company', async () => {
      const db = makeDb([[{ id: STORE_ID }], []]);
      const svc = new NotificationPreferencesService(db as never);

      await expect(
        svc.addStoreRecipient(COMPANY_ID, STORE_ID, { userId: OWNER_A }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('stores an extra address lower-cased', async () => {
      const db = makeDb([[{ id: STORE_ID }]]);
      const svc = new NotificationPreferencesService(db as never);

      await svc.addStoreRecipient(COMPANY_ID, STORE_ID, {
        email: ' Warehouse@Shop.ng ',
      });

      expect(db._values).toHaveBeenCalledWith({
        companyId: COMPANY_ID,
        storeId: STORE_ID,
        userId: null,
        email: 'warehouse@shop.ng',
      });
    });

    it('says so when the person is already on the list', async () => {
      const db = makeDb([[{ id: STORE_ID }]]);
      db._insertReturning.mockResolvedValue([]);
      const svc = new NotificationPreferencesService(db as never);

      await expect(
        svc.addStoreRecipient(COMPANY_ID, STORE_ID, { email: 'a@shop.ng' }),
      ).rejects.toThrow('Already on the list');
    });

    it("refuses another company's store", async () => {
      const db = makeDb([[]]);
      const svc = new NotificationPreferencesService(db as never);

      await expect(
        svc.addStoreRecipient(COMPANY_ID, STORE_ID, { email: 'a@shop.ng' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
