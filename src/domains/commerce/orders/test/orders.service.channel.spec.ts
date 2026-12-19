import { BadRequestException } from '@nestjs/common';
import { OrdersService } from '../orders.service';
import {
  channelLockedReason,
  PICKABLE_CHANNELS,
} from '../input/sales-channel.type';
import { orderEvents, orders } from 'src/infrastructure/drizzle/schema';

/**
 * An order's sales channel, put right after the sale: on orders entered by
 * hand and on till sales, never on website orders. The query builder is
 * stubbed: what's tested is what gets written.
 */
describe('OrdersService channel', () => {
  const baseOrder = {
    id: 'order-1',
    companyId: 'co-1',
    storeId: 'store-1',
    status: 'paid',
    channel: 'instagram',
    checkoutId: null as string | null,
    soldAtTill: false,
  };

  const make = (order: Partial<typeof baseOrder>) => {
    const row = { ...baseOrder, ...order };
    const updates: Record<string, any>[] = [];
    const events: Record<string, any>[] = [];

    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ['where', 'for', 'limit']) c[m] = () => c;
      c.execute = async () => rows;
      return c;
    };

    const tx = {
      select: () => ({
        from: (table: unknown) => chain(table === orders ? [row] : []),
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, any>) => {
          if (table === orders) updates.push(values);
          const c: Record<string, unknown> = {};
          c.where = () => c;
          c.returning = () => c;
          c.execute = async () => [{ ...row, ...values }];
          return c;
        },
      }),
      insert: (table: unknown) => ({
        values: async (values: Record<string, any>) => {
          if (table === orderEvents) events.push(values);
        },
      }),
    };

    const db = {
      transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
      ...tx,
    };
    const cache = { bumpCompanyVersion: jest.fn() };

    const svc = new OrdersService(
      db as never,
      cache as never,
      {} as never, // stock
      {} as never, // ledger
      {} as never, // zohoBooks
      {} as never, // notifications
      {} as never, // payments
      {} as never, // loyalty
      {} as never, // audit
      {} as never, // invoices
      { emit: jest.fn() } as never, // events
      {} as never, // companySettings
    );

    return { svc, updates, events, cache };
  };

  it('changes a hand-entered order and says so in its history', async () => {
    const { svc, updates, events, cache } = make({ channel: 'instagram' });

    const res = await svc.setChannel('co-1', 'order-1', 'whatsapp', {
      id: 'user-1',
    } as never);

    expect(res.channel).toBe('whatsapp');
    expect(updates[0]).toMatchObject({ channel: 'whatsapp' });
    expect(events).toEqual([
      expect.objectContaining({
        type: 'channel_updated',
        actorUserId: 'user-1',
        message: 'Channel changed from Instagram to WhatsApp',
      }),
    ]);
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('co-1');
  });

  it('writes nothing when the channel is the same', async () => {
    const { svc, updates, events, cache } = make({ channel: 'manual' });

    await svc.setChannel('co-1', 'order-1', 'manual');

    expect(updates).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(cache.bumpCompanyVersion).not.toHaveBeenCalled();
  });

  it('changes a fulfilled till sale and keeps it a till sale', async () => {
    const { svc, updates, events } = make({
      channel: 'pos',
      soldAtTill: true,
      status: 'fulfilled',
    });

    const res = await svc.setChannel('co-1', 'order-1', 'whatsapp');

    expect(res.channel).toBe('whatsapp');
    expect(res.soldAtTill).toBe(true);
    expect(updates[0]).not.toHaveProperty('soldAtTill');
    expect(events[0]).toMatchObject({
      message: 'Channel changed from Till to WhatsApp',
    });
  });

  it('puts a till sale back on the till', async () => {
    const { svc, updates } = make({ channel: 'whatsapp', soldAtTill: true });

    const res = await svc.setChannel('co-1', 'order-1', 'pos');

    expect(res.channel).toBe('pos');
    expect(updates[0]).toMatchObject({ channel: 'pos' });
  });

  it.each([
    ['a website order', { channel: 'online', checkoutId: 'co-1' }, 'instagram'],
    [
      'a WhatsApp checkout',
      { channel: 'whatsapp', checkoutId: 'co-2' },
      'instagram',
    ],
    ['a cancelled order', { status: 'cancelled' }, 'instagram'],
    ['the till for an order not sold there', { channel: 'instagram' }, 'pos'],
  ] as const)('refuses %s', async (_name, order, to) => {
    const { svc, updates } = make(order);

    await expect(svc.setChannel('co-1', 'order-1', to)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(updates).toHaveLength(0);
  });

  it('never offers the till as a channel to pick', () => {
    expect(PICKABLE_CHANNELS).not.toContain('pos');
    expect(PICKABLE_CHANNELS).toContain('manual');
  });

  it('unlocks hand-entered orders and till sales, not website orders', () => {
    expect(
      channelLockedReason({
        channel: 'tiktok',
        checkoutId: null,
        status: 'fulfilled',
        soldAtTill: false,
      }),
    ).toBeNull();
    expect(
      channelLockedReason({
        channel: 'pos',
        checkoutId: null,
        status: 'fulfilled',
        soldAtTill: true,
      }),
    ).toBeNull();
    expect(
      channelLockedReason({
        channel: 'online',
        checkoutId: null,
        status: 'paid',
        soldAtTill: false,
      }),
    ).not.toBeNull();
  });
});
