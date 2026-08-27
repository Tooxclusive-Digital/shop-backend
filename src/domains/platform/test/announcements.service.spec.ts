/// <reference types="jest" />
import { AnnouncementsService } from '../services/announcements.service';

const ADMIN_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const ANNOUNCEMENT_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

function makeDb() {
  const insertReturning = jest
    .fn()
    .mockResolvedValue([
      { id: ANNOUNCEMENT_ID, title: 'Heads up', body: 'We shipped something.' },
    ]);
  const updateReturning = jest
    .fn()
    .mockResolvedValue([{ id: ANNOUNCEMENT_ID, recipientCount: 42 }]);
  const onConflictDoNothing = jest.fn(() => ({ execute: jest.fn() }));

  const db = {
    insert: jest.fn(() => ({
      values: jest.fn(() => ({
        returning: insertReturning,
        onConflictDoNothing,
      })),
    })),
    update: jest.fn(() => ({
      set: db_set,
    })),
    _updateReturning: updateReturning,
  } as Record<string, unknown>;

  const db_set = jest.fn(() => ({
    where: jest.fn(() => ({ returning: updateReturning })),
  }));
  (db as Record<string, unknown>)._set = db_set;
  (db as Record<string, unknown>)._onConflictDoNothing = onConflictDoNothing;

  return db as never as Record<string, jest.Mock> & Record<string, unknown>;
}

describe('AnnouncementsService', () => {
  it('writes the announcement before pushing, so a delivered push always has a record', async () => {
    const db = makeDb();
    const order: string[] = [];
    (db.insert as jest.Mock).mockImplementation(() => {
      order.push('insert');
      return {
        values: jest.fn(() => ({
          returning: jest
            .fn()
            .mockResolvedValue([
              { id: ANNOUNCEMENT_ID, title: 'Heads up', body: 'Body' },
            ]),
        })),
      };
    });
    const push = {
      broadcastAll: jest.fn(async () => {
        order.push('push');
        return { recipientCount: 42 };
      }),
    };

    const svc = new AnnouncementsService(db as never, push as never);
    await svc.send({ title: 'Heads up', body: 'Body', sentBy: ADMIN_ID });

    expect(order).toEqual(['insert', 'push']);
  });

  it('records how many devices the push actually reached', async () => {
    const db = makeDb();
    const push = {
      broadcastAll: jest.fn().mockResolvedValue({ recipientCount: 42 }),
    };

    const svc = new AnnouncementsService(db as never, push as never);
    const result = await svc.send({
      title: 'Heads up',
      body: 'Body',
      sentBy: ADMIN_ID,
    });

    expect((db._set as jest.Mock).mock.calls[0][0]).toEqual({
      recipientCount: 42,
    });
    expect(result.recipientCount).toBe(42);
  });

  it('sends the announcement id in the push payload so a tap can deep-link', async () => {
    const db = makeDb();
    const push = {
      broadcastAll: jest.fn().mockResolvedValue({ recipientCount: 1 }),
    };

    const svc = new AnnouncementsService(db as never, push as never);
    await svc.send({ title: 'Heads up', body: 'Body', sentBy: ADMIN_ID });

    expect(push.broadcastAll).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { type: 'announcement', announcementId: ANNOUNCEMENT_ID },
      }),
    );
  });

  it('marks as read idempotently, so a repeated tap does not error', async () => {
    const db = makeDb();
    const push = { broadcastAll: jest.fn() };

    const svc = new AnnouncementsService(db as never, push as never);
    await svc.markAsRead(
      ANNOUNCEMENT_ID,
      'cccccccc-0000-4000-8000-000000000003',
    );

    expect(db._onConflictDoNothing).toHaveBeenCalled();
  });
});
